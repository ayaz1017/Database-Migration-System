import os
from datetime import datetime, timedelta, timezone
from typing import Optional, Any, Union
import jwt
from jwt import InvalidTokenError as JWTError
from passlib.context import CryptContext
from pydantic import BaseModel
import sqlite3
import uuid
from fastapi import HTTPException, status, Depends, Request
from fastapi.security import OAuth2PasswordBearer, HTTPBearer, HTTPAuthorizationCredentials
import secrets


from backend.database.config import ensure_dotenv_loaded, get_db_path, get_sqlite_connection

ensure_dotenv_loaded()

def get_secret_key() -> str:
    secret = (
        os.environ.get("SECRET_KEY")
        or os.environ.get("JWT_SECRET_KEY")
    )
    environment = os.getenv("ENVIRONMENT", os.getenv("ENV", "development")).lower()
    if not secret:
        if environment not in {"development", "dev", "test", "testing", "local"}:
            raise RuntimeError("SECRET_KEY or JWT_SECRET_KEY must be set outside development/test mode")
        return "super_secret_dev_key_only_for_testing"
    if environment not in {"development", "dev", "test", "testing", "local"} and secret in {
        "super_secret_dev_key_only_for_testing", "secret", "changeme", "changeme123"
    }:
        raise RuntimeError("SECRET_KEY/JWT_SECRET_KEY is a known development default")
    return secret

SECRET_KEY = get_secret_key()
ALGORITHM = "HS256"
ACCESS_TOKEN_EXPIRE_MINUTES = 30
REFRESH_TOKEN_EXPIRE_DAYS = 7


DB_FILE = get_db_path()

pwd_context = CryptContext(schemes=["bcrypt"], deprecated="auto")
oauth2_scheme = OAuth2PasswordBearer(tokenUrl="/auth/login", auto_error=False)

def verify_password(plain_password: str, hashed_password: str) -> bool:
    return pwd_context.verify(plain_password, hashed_password)

def get_password_hash(password: str) -> str:
    return pwd_context.hash(password)

def create_access_token(data: dict, expires_delta: Optional[timedelta] = None):
    to_encode = data.copy()
    now = datetime.now(timezone.utc)
    if expires_delta:
        expire = now + expires_delta
    else:
        expire = now + timedelta(minutes=ACCESS_TOKEN_EXPIRE_MINUTES)
    to_encode.update({"exp": expire, "jti": str(uuid.uuid4())})
    encoded_jwt = jwt.encode(to_encode, get_secret_key(), algorithm=ALGORITHM)
    return encoded_jwt

def create_refresh_token(user_id: str):
    expires_at = datetime.now(timezone.utc) + timedelta(days=REFRESH_TOKEN_EXPIRE_DAYS)
    token = str(uuid.uuid4())

    conn = get_sqlite_connection(timeout=5.0)
    try:
        cursor = conn.cursor()
        cursor.execute(
            "INSERT INTO refresh_tokens (token, user_id, expires_at) VALUES (?, ?, ?)",
            (token, user_id, expires_at.isoformat())
        )
        conn.commit()
    finally:
        conn.close()
    
    return token

def verify_token(token: str) -> Optional[dict]:
    try:
        payload = jwt.decode(token, get_secret_key(), algorithms=[ALGORITHM])
        return payload
    except JWTError:
        return None

def get_db():
    return get_sqlite_connection(row_factory=True)

def get_current_user(request: Request, bearer: Optional[str] = Depends(oauth2_scheme)):
    token = bearer or request.cookies.get("access_token")
    payload = verify_token(token)
    if not payload:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Could not validate credentials",
            headers={"WWW-Authenticate": "Bearer"},
        )
    user_id: str = payload.get("sub")
    if user_id is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Could not validate credentials",
            headers={"WWW-Authenticate": "Bearer"},
        )
    
    conn = get_db()
    try:
        cursor = conn.cursor()
        cursor.execute(
            "SELECT * FROM users WHERE id = ?",
            (user_id,),
        )
        user = cursor.fetchone()
    finally:
        conn.close()
    
    if user is None:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="User not found")
    
    return dict(user)

def require_admin(current_user: dict = Depends(get_current_user)):
    if current_user["role"] != "Admin":
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Not enough privileges")
    return current_user

def require_member_or_above(current_user: dict = Depends(get_current_user)):
    if current_user["role"] not in ["Admin", "Member"]:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Not enough privileges")
    return current_user
