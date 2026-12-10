"""Create the first Fluxline administrator from an interactive terminal session."""
from getpass import getpass
import re
import uuid

from backend.main import init_db
from backend.database.config import get_sqlite_connection
from backend.services.auth_service import get_password_hash


def main() -> None:
    init_db()
    email = input("Admin email: ").strip().lower()
    if not re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]+", email):
        raise SystemExit("Enter a valid email address.")
    password = getpass("Admin password (minimum 12 characters): ")
    if len(password) < 12:
        raise SystemExit("Password must be at least 12 characters.")
    if password != getpass("Confirm password: "):
        raise SystemExit("Passwords do not match.")

    org_id, user_id = str(uuid.uuid4()), str(uuid.uuid4())
    conn = get_sqlite_connection()
    try:
        cursor = conn.cursor()
        cursor.execute("SELECT COUNT(*) FROM users")
        if cursor.fetchone()[0] != 0:
            raise SystemExit("Bootstrap is available only for an empty user database.")
        cursor.execute("SELECT 1 FROM users WHERE LOWER(email) = ?", (email,))
        if cursor.fetchone():
            raise SystemExit("An account with this email already exists.")
        conn.execute("INSERT INTO organizations (id, name) VALUES (?, ?)", (org_id, f"{email.split('@')[0]}'s Org"))
        conn.execute("INSERT INTO users (id, org_id, email, hashed_password, role) VALUES (?, ?, ?, ?, 'Admin')", (user_id, org_id, email, get_password_hash(password)))
        conn.commit()
    finally:
        conn.close()
    print(f"Created administrator account for {email}.")


if __name__ == "__main__":
    main()
