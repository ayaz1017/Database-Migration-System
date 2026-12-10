from fastapi import APIRouter, Depends, HTTPException, status, Query, Request
from fastapi.responses import RedirectResponse
from pydantic import BaseModel, EmailStr
from typing import List, Optional
import sqlite3
import uuid
import urllib.parse
import secrets
from datetime import datetime, timezone

from backend.services.auth_service import (
    create_access_token,
    create_refresh_token,
    get_password_hash,
    verify_password,
    get_current_user,
    require_admin,
    require_member_or_above,
    get_db,
    DB_FILE
)
from backend.services.oauth_service import (
    is_google_configured,
    is_github_configured,
    generate_oauth_state,
    validate_oauth_state,
    get_google_auth_url,
    get_github_auth_url,
    exchange_google_code_for_user,
    exchange_github_code_for_user,
    sync_oauth_user,
    FRONTEND_URL,
)
from fastapi.security import OAuth2PasswordRequestForm

router = APIRouter(prefix="/auth", tags=["auth"])
_auth_attempts: dict[tuple[str, str], list[float]] = {}

def _enforce_ip_rate_limit(request: Request, scope: str, limit: int):
    import time, os
    now = time.time()
    ip = request.client.host if request.client else "unknown"
    key = (scope, ip)
    recent = [stamp for stamp in _auth_attempts.get(key, []) if now - stamp < 900]
    effective_limit = limit if os.getenv("ENVIRONMENT", "development").lower() == "production" else max(limit, 100)
    if len(recent) >= effective_limit:
        raise HTTPException(status_code=429, detail="Too many authentication attempts. Try again later.")
    recent.append(now)
    if len(_auth_attempts) > 5000:
        for old_key, stamps in list(_auth_attempts.items()):
            if not stamps or now - stamps[-1] >= 900:
                _auth_attempts.pop(old_key, None)
    _auth_attempts[key] = recent

class UserCreate(BaseModel):
    email: EmailStr
    password: str
    role: str = "Viewer"

class UserResponse(BaseModel):
    id: str
    org_id: str
    email: EmailStr
    role: str
    name: Optional[str] = None
    avatar_url: Optional[str] = None
    oauth_provider: Optional[str] = None

class Token(BaseModel):
    access_token: str
    refresh_token: str
    token_type: str

class RefreshRequest(BaseModel):
    refresh_token: Optional[str] = None

class ChangePasswordRequest(BaseModel):
    old_password: str
    new_password: str

def _set_auth_cookies(response, access_token: str, refresh_token: str):
    import os
    secure = os.getenv("ENVIRONMENT", "development").lower() == "production"
    response.set_cookie("access_token", access_token, httponly=True, secure=secure, samesite="lax", max_age=1800, path="/")
    response.set_cookie("refresh_token", refresh_token, httponly=True, secure=secure, samesite="lax", max_age=604800, path="/auth")

def _clear_auth_cookies(response):
    response.delete_cookie("access_token", path="/")
    response.delete_cookie("refresh_token", path="/auth")

def _oauth_response(auth_result, redirect_to):
    from fastapi.responses import RedirectResponse
    import os
    target = redirect_to if redirect_to.startswith("/") and not redirect_to.startswith("//") else "/app"
    response = RedirectResponse(url=f"{FRONTEND_URL}/auth/callback?redirect={urllib.parse.quote(target)}", status_code=303)
    _set_auth_cookies(response, auth_result["access_token"], auth_result["refresh_token"])
    response.delete_cookie("oauth_state", path="/auth")
    return response

def _set_oauth_state_cookie(response, state):
    import os
    response.set_cookie("oauth_state", state, httponly=True, secure=os.getenv("ENVIRONMENT", "development").lower() == "production", samesite="lax", max_age=600, path="/auth")

@router.post("/register", response_model=UserResponse)
def register(user: UserCreate, request: Request):
    import os
    from fastapi import HTTPException
    if os.getenv("ALLOW_PUBLIC_SIGNUP", "true" if os.getenv("ENVIRONMENT", "development").lower() != "production" else "false").lower() not in {"1", "true", "yes"}:
        raise HTTPException(status_code=403, detail="Public signup is disabled")
    _enforce_ip_rate_limit(request, "register", 5)
    clean_email = user.email.strip().lower()
    conn = get_db()
    cursor = conn.cursor()
    cursor.execute("SELECT id FROM users WHERE LOWER(email) = ?", (clean_email,))
    if cursor.fetchone():
        conn.close()
        raise HTTPException(status_code=400, detail="Email already registered")
    
    org_id = str(uuid.uuid4())
    user_id = str(uuid.uuid4())
    hashed_pw = get_password_hash(user.password)
    
    org_name = f"{clean_email.split('@')[0]}'s Org"
    cursor.execute("INSERT INTO organizations (id, name) VALUES (?, ?)", (org_id, org_name))
    cursor.execute(
        "INSERT INTO users (id, org_id, email, hashed_password, role) VALUES (?, ?, ?, ?, ?)",
        (user_id, org_id, clean_email, hashed_pw, "Admin")
    )
    conn.commit()
    
    cursor.execute("SELECT * FROM users WHERE id = ?", (user_id,))
    new_user = cursor.fetchone()
    conn.close()
    return dict(new_user)

@router.post("/login")
def login(request: Request, form_data: OAuth2PasswordRequestForm = Depends()):
    _enforce_ip_rate_limit(request, "login", 10)
    clean_email = form_data.username.strip().lower()
    conn = get_db()
    cursor = conn.cursor()
    cursor.execute("SELECT * FROM users WHERE LOWER(email) = ?", (clean_email,))
    user = cursor.fetchone()
    conn.close()
    
    if not user or not verify_password(form_data.password, user["hashed_password"]):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Incorrect email or password",
            headers={"WWW-Authenticate": "Bearer"},
        )
    
    access_token = create_access_token(data={"sub": user["id"], "org_id": user["org_id"], "role": user["role"]})
    refresh_token = create_refresh_token(user["id"])
    from fastapi.responses import JSONResponse
    response = JSONResponse({"user": {"id": user["id"], "org_id": user["org_id"], "email": user["email"], "role": user["role"]}})
    _set_auth_cookies(response, access_token, refresh_token)
    return response

@router.post("/refresh")
def refresh_token(req: RefreshRequest, request: Request):
    refresh_value = req.refresh_token or request.cookies.get("refresh_token")
    if not refresh_value:
        raise HTTPException(status_code=401, detail="Invalid refresh token")
    conn = get_db()
    cursor = conn.cursor()
    cursor.execute("SELECT * FROM refresh_tokens WHERE token = ?", (refresh_value,))
    token_row = cursor.fetchone()
    
    if not token_row:
        conn.close()
        raise HTTPException(status_code=401, detail="Invalid refresh token")
        
    expires_at = datetime.fromisoformat(token_row["expires_at"])
    if expires_at.tzinfo is None:
        expires_at = expires_at.replace(tzinfo=timezone.utc)
    if expires_at < datetime.now(timezone.utc):
        cursor.execute("DELETE FROM refresh_tokens WHERE token = ?", (refresh_value,))
        conn.commit()
        conn.close()
        raise HTTPException(status_code=401, detail="Refresh token expired")
        
    user_id = token_row["user_id"]
    cursor.execute("SELECT * FROM users WHERE id = ?", (user_id,))
    user = cursor.fetchone()
    
    # Rotate refresh token
    cursor.execute("DELETE FROM refresh_tokens WHERE token = ?", (refresh_value,))
    conn.commit()
    conn.close()
    
    access_token = create_access_token(data={"sub": user["id"], "org_id": user["org_id"], "role": user["role"]})
    new_refresh = create_refresh_token(user["id"])
    from fastapi.responses import JSONResponse
    response = JSONResponse({"message": "Session refreshed"})
    _set_auth_cookies(response, access_token, new_refresh)
    return response

@router.post("/logout")
def logout(req: RefreshRequest, request: Request, current_user: dict = Depends(get_current_user)):
    conn = get_db()
    cursor = conn.cursor()
    cursor.execute("DELETE FROM refresh_tokens WHERE token = ? AND user_id = ?", (req.refresh_token or request.cookies.get("refresh_token"), current_user["id"]))
    conn.commit()
    conn.close()
    from fastapi.responses import JSONResponse
    response = JSONResponse({"message": "Logged out successfully"})
    _clear_auth_cookies(response)
    return response

@router.get("/csrf")
def get_csrf_token(request: Request):
    import secrets, os
    from fastapi.responses import JSONResponse
    token = secrets.token_urlsafe(32)
    response = JSONResponse({"csrf_token": token})
    response.set_cookie("csrf_token", token, httponly=False, secure=os.getenv("ENVIRONMENT", "development").lower() == "production", samesite="lax", max_age=3600, path="/")
    return response

@router.get("/me", response_model=UserResponse)
def get_me(current_user: dict = Depends(get_current_user)):
    return dict(current_user)

@router.post("/change-password")
def change_password(req: ChangePasswordRequest, current_user: dict = Depends(get_current_user)):
    if not verify_password(req.old_password, current_user["hashed_password"]):
        raise HTTPException(status_code=400, detail="Incorrect old password")
    
    hashed_pw = get_password_hash(req.new_password)
    conn = get_db()
    cursor = conn.cursor()
    cursor.execute("UPDATE users SET hashed_password = ? WHERE id = ?", (hashed_pw, current_user["id"]))
    
    cursor.execute("DELETE FROM refresh_tokens WHERE user_id = ?", (current_user["id"],))
    conn.commit()
    conn.close()
    return {"message": "Password updated successfully"}

@router.post("/invite", response_model=UserResponse)
def invite_user(user: UserCreate, current_user: dict = Depends(require_admin)):
    conn = get_db()
    cursor = conn.cursor()
    cursor.execute("SELECT id FROM users WHERE email = ?", (user.email,))
    if cursor.fetchone():
        conn.close()
        raise HTTPException(status_code=400, detail="Email already registered")
        
    user_id = str(uuid.uuid4())
    hashed_pw = get_password_hash(user.password) 
    
    cursor.execute(
        "INSERT INTO users (id, org_id, email, hashed_password, role) VALUES (?, ?, ?, ?, ?)",
        (user_id, current_user["org_id"], user.email, hashed_pw, user.role)
    )
    conn.commit()
    cursor.execute("SELECT * FROM users WHERE id = ?", (user_id,))
    new_user = cursor.fetchone()
    conn.close()
    return dict(new_user)

@router.get("/users", response_model=List[UserResponse])
def list_users(current_user: dict = Depends(require_admin)):
    conn = get_db()
    cursor = conn.cursor()
    cursor.execute("SELECT * FROM users WHERE org_id = ?", (current_user["org_id"],))
    users = cursor.fetchall()
    conn.close()
    return [dict(u) for u in users]

# ----------------------------------------------------
# OAuth Provider Status & Endpoints
# ----------------------------------------------------

@router.get("/providers")
def get_oauth_providers():
    """Return configuration status and callback URLs for supported OAuth providers."""
    import os
    return {
        "google": {
            "configured": is_google_configured(),
            "callback_url": os.environ.get("GOOGLE_CALLBACK_URL", "http://localhost:8000/auth/google/callback"),
        },
        "github": {
            "configured": is_github_configured(),
            "callback_url": os.environ.get("GITHUB_CALLBACK_URL", "http://localhost:8000/auth/github/callback"),
        },
    }


# ----------------------------------------------------
# Google OAuth Endpoints
# ----------------------------------------------------

@router.get("/google/url")
def get_google_oauth_url(redirect_to: str = Query(default="/app")):
    if not is_google_configured():
        raise HTTPException(
            status_code=400,
            detail="Google OAuth is not configured. Missing GOOGLE_CLIENT_ID or GOOGLE_CLIENT_SECRET in server environment."
        )
    state = generate_oauth_state("google", redirect_to)
    from fastapi.responses import JSONResponse
    response = JSONResponse({"url": get_google_auth_url(state)})
    _set_oauth_state_cookie(response, state)
    return response

@router.get("/google")
def initiate_google_oauth(redirect_to: str = Query(default="/app")):
    if not is_google_configured():
        err_msg = urllib.parse.quote("Google OAuth is not configured. Missing GOOGLE_CLIENT_ID or GOOGLE_CLIENT_SECRET.")
        return RedirectResponse(url=f"{FRONTEND_URL}/login?error={err_msg}")
    state = generate_oauth_state("google", redirect_to)
    response = RedirectResponse(url=get_google_auth_url(state))
    _set_oauth_state_cookie(response, state)
    return response

@router.get("/google/callback")
async def google_oauth_callback(
    request: Request,
    code: Optional[str] = None,
    state: Optional[str] = None,
    error: Optional[str] = None
):
    if error:
        err_msg = urllib.parse.quote(f"Google login was cancelled: {error}")
        return RedirectResponse(url=f"{FRONTEND_URL}/login?error={err_msg}")
    
    if not code or not state:
        err_msg = urllib.parse.quote("Missing authorization code or state from Google.")
        return RedirectResponse(url=f"{FRONTEND_URL}/login?error={err_msg}")

    state_payload = validate_oauth_state(state, expected_provider="google")
    if not state_payload or not request.cookies.get("oauth_state") or not secrets.compare_digest(state, request.cookies["oauth_state"]):
        err_msg = urllib.parse.quote("OAuth security validation failed or session expired. Please try again.")
        return RedirectResponse(url=f"{FRONTEND_URL}/login?error={err_msg}")

    try:
        provider_user = await exchange_google_code_for_user(code)
        auth_result = sync_oauth_user(provider_user)
        target = state_payload.get("redirect_to", "/app")
        return _oauth_response(auth_result, target)
    except Exception as e:
        err_msg = urllib.parse.quote(f"Unable to sign in with Google: {str(e)}")
        return RedirectResponse(url=f"{FRONTEND_URL}/login?error={err_msg}")

# ----------------------------------------------------
# GitHub OAuth Endpoints
# ----------------------------------------------------

@router.get("/github/url")
def get_github_oauth_url(redirect_to: str = Query(default="/app")):
    if not is_github_configured():
        raise HTTPException(
            status_code=400,
            detail="GitHub OAuth is not configured. Missing GITHUB_CLIENT_ID or GITHUB_CLIENT_SECRET in server environment."
        )
    state = generate_oauth_state("github", redirect_to)
    from fastapi.responses import JSONResponse
    response = JSONResponse({"url": get_github_auth_url(state)})
    _set_oauth_state_cookie(response, state)
    return response

@router.get("/github")
def initiate_github_oauth(redirect_to: str = Query(default="/app")):
    if not is_github_configured():
        err_msg = urllib.parse.quote("GitHub OAuth is not configured. Missing GITHUB_CLIENT_ID or GITHUB_CLIENT_SECRET.")
        return RedirectResponse(url=f"{FRONTEND_URL}/login?error={err_msg}")
    state = generate_oauth_state("github", redirect_to)
    response = RedirectResponse(url=get_github_auth_url(state))
    _set_oauth_state_cookie(response, state)
    return response

@router.get("/github/callback")
async def github_oauth_callback(
    request: Request,
    code: Optional[str] = None,
    state: Optional[str] = None,
    error: Optional[str] = None
):
    if error:
        err_msg = urllib.parse.quote(f"GitHub authentication was cancelled: {error}")
        return RedirectResponse(url=f"{FRONTEND_URL}/login?error={err_msg}")
    
    if not code or not state:
        err_msg = urllib.parse.quote("Missing authorization code or state from GitHub.")
        return RedirectResponse(url=f"{FRONTEND_URL}/login?error={err_msg}")

    state_payload = validate_oauth_state(state, expected_provider="github")
    if not state_payload or not request.cookies.get("oauth_state") or not secrets.compare_digest(state, request.cookies["oauth_state"]):
        err_msg = urllib.parse.quote("OAuth security validation failed or session expired. Please try again.")
        return RedirectResponse(url=f"{FRONTEND_URL}/login?error={err_msg}")

    try:
        provider_user = await exchange_github_code_for_user(code)
        auth_result = sync_oauth_user(provider_user)
        target = state_payload.get("redirect_to", "/app")
        return _oauth_response(auth_result, target)
    except Exception as e:
        err_msg = urllib.parse.quote(f"Unable to sign in with GitHub: {str(e)}")
        return RedirectResponse(url=f"{FRONTEND_URL}/login?error={err_msg}")

