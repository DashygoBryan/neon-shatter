import os
from dataclasses import dataclass
from pathlib import Path


ROOT = Path(__file__).resolve().parent.parent


@dataclass(frozen=True)
class Config:
    host: str
    port: int
    db_path: Path
    frontend_dir: Path

    @classmethod
    def from_env(cls):
        return cls(
            host=os.environ.get("HOST", "127.0.0.1"),
            port=int(os.environ.get("PORT", "8000")),
            db_path=Path(os.environ.get("DB_PATH", ROOT / "data/neon_shatter.db")),
            frontend_dir=Path(os.environ.get("FRONTEND_DIR", ROOT / "frontend")),
        )
