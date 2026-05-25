from functools import lru_cache
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    app_name: str = "Fixture Intelligence API"
    database_url: str = "sqlite:///./fixture_intake.db"
    upload_dir: Path = Path("storage/fixture-intake/uploads")
    openai_api_key: str | None = None
    openai_model: str = "gpt-4.1-mini"

    model_config = SettingsConfigDict(
        env_file=".env",
        env_prefix="FIXTURE_INTELLIGENCE_",
        extra="ignore",
    )


@lru_cache
def get_settings() -> Settings:
    return Settings()

