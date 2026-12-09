"""Teacher-side copy of universal project tokens, kept in ONE AWS Secrets Manager secret.

The secret's JSON is a map: {"<token id>": "<plaintext mds_ token>", ...}. The token id is the SHA-256 the
portal already uses (tok#<sha256>), so a copy can always be matched to its record. Only the teacher's reveal
endpoint reads it. Students never reach this module.

Why one secret: a secret costs about $0.40 a month, so one secret for all projects keeps the bill flat as
the class grows. The trade-off is that every write rewrites the whole map; writes are serialised inside one
Lambda process by a lock. Two Lambdas writing at the same moment could lose a copy (the token itself is
never lost; the teacher can then attach it again).

Logging: never log a token value, only the token id and the outcome.
"""
import hashlib
import json
import logging
import os
import threading

logger = logging.getLogger(__name__)

_lock = threading.Lock()
_client_cache = {}
# Tests replace this with a MemoryVault. Production uses the Secrets Manager client below.
_store = None


class VaultError(Exception):
    """The vault is missing or unreadable. The message is safe to show the teacher."""


def secret_name():
    name = os.environ.get("TOKEN_VAULT_SECRET", "").strip()
    if not name:
        raise VaultError("Token vault is not configured (TOKEN_VAULT_SECRET is missing).")
    return name


class SecretsManagerVault:
    """Reads and writes the whole map in one secret. Callers hold _lock around read-modify-write."""

    def _client(self):
        if "sm" not in _client_cache:
            import boto3
            _client_cache["sm"] = boto3.client("secretsmanager")
        return _client_cache["sm"]

    def read_map(self):
        try:
            raw = self._client().get_secret_value(SecretId=secret_name()).get("SecretString") or "{}"
        except Exception as error:  # noqa: BLE001 - any AWS failure must surface as a clear teacher message
            logger.error("vault read failed: %s", type(error).__name__)
            raise VaultError("Could not read the token vault. Try again in a minute.") from error
        try:
            data = json.loads(raw)
        except json.JSONDecodeError as error:
            logger.error("vault secret is not valid JSON")
            raise VaultError("The token vault holds unreadable data. Tell the platform owner.") from error
        if not isinstance(data, dict):
            raise VaultError("The token vault holds unreadable data. Tell the platform owner.")
        return data

    def write_map(self, data):
        try:
            self._client().put_secret_value(SecretId=secret_name(), SecretString=json.dumps(data, sort_keys=True))
        except Exception as error:  # noqa: BLE001
            logger.error("vault write failed: %s", type(error).__name__)
            raise VaultError("Could not save to the token vault. Try again in a minute.") from error


class MemoryVault:
    """In-memory stand-in for tests."""

    def __init__(self):
        self.data = {}

    def read_map(self):
        return dict(self.data)

    def write_map(self, data):
        self.data = dict(data)


def vault():
    global _store
    if _store is None:
        _store = SecretsManagerVault()
    return _store


def save(token_id, token):
    """Store the plaintext token under its id. Overwrites an earlier copy for the same id."""
    logger.info("vault save token_id=%s", token_id[:12])
    with _lock:
        data = vault().read_map()
        data[token_id] = token
        vault().write_map(data)


def forget(token_id):
    """Drop a copy, used only to undo a create that failed after the copy was saved."""
    logger.info("vault forget token_id=%s", token_id[:12])
    with _lock:
        data = vault().read_map()
        if data.pop(token_id, None) is not None:
            vault().write_map(data)


def load(token_id):
    """The stored plaintext token, or None when this project has no copy yet."""
    with _lock:
        return vault().read_map().get(token_id)


def matches(token_id, token):
    """True when the pasted token is the one whose SHA-256 is token_id. The portal's token_hash does the same hash."""
    return hashlib.sha256(token.strip().encode()).hexdigest() == token_id
