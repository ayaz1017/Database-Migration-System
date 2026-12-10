"""Shared SSRF defenses for every user-supplied database connection target."""
import ipaddress
import os
import socket


def validate_database_host(host: str, port: int | None = None) -> None:
    normalized = host.strip().rstrip(".").lower()
    if not normalized or any(char in normalized for char in " /\\@"):
        raise ValueError("Invalid database host")

    allowlist = {item.strip().lower() for item in os.getenv("DB_HOST_ALLOWLIST", "").split(",") if item.strip()}
    if allowlist and normalized not in allowlist:
        raise ValueError("Database host is not allowlisted")
    if os.getenv("ENVIRONMENT", "development").lower() not in {"production", "prod"}:
        return

    try:
        addresses = {ipaddress.ip_address(normalized)}
    except ValueError:
        try:
            addresses = {
                ipaddress.ip_address(result[4][0])
                for result in socket.getaddrinfo(normalized, port or 0, type=socket.SOCK_STREAM)
            }
        except socket.gaierror as exc:
            raise ValueError("Database host could not be resolved") from exc
    if any(not address.is_global for address in addresses) and normalized not in allowlist:
        raise ValueError("Private, loopback, and link-local database hosts require DB_HOST_ALLOWLIST")
