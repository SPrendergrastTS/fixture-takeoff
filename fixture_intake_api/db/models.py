import enum
import uuid
from datetime import datetime

from sqlalchemy import DateTime, Enum, ForeignKey, Integer, JSON, String, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from fixture_intake_api.db.session import Base


def new_id() -> str:
    return str(uuid.uuid4())


class DocumentType(str, enum.Enum):
    fixture_schedule = "fixture_schedule"
    lighting_schedule = "lighting_schedule"
    reflected_ceiling_plan = "reflected_ceiling_plan"
    quote = "quote"
    submittal = "submittal"
    spec_book = "spec_book"
    unknown = "unknown"


class DocumentStatus(str, enum.Enum):
    uploaded = "uploaded"
    extracted = "extracted"
    failed = "failed"


class FixtureStatus(str, enum.Enum):
    ready_for_search = "ready_for_search"
    missing_required_data = "missing_required_data"
    conflicting_data = "conflicting_data"
    low_confidence_extraction = "low_confidence_extraction"
    needs_review = "needs_review"
    approved_for_search = "approved_for_search"


class SearchTaskStatus(str, enum.Enum):
    queued = "queued"
    in_progress = "in_progress"
    completed = "completed"
    failed = "failed"


class Document(Base):
    __tablename__ = "documents"

    id: Mapped[str] = mapped_column(String, primary_key=True, default=new_id)
    filename: Mapped[str] = mapped_column(String, nullable=False)
    content_type: Mapped[str | None] = mapped_column(String, nullable=True)
    file_path: Mapped[str] = mapped_column(String, nullable=False)
    document_type: Mapped[DocumentType] = mapped_column(
        Enum(DocumentType), default=DocumentType.unknown, nullable=False
    )
    status: Mapped[DocumentStatus] = mapped_column(
        Enum(DocumentStatus), default=DocumentStatus.uploaded, nullable=False
    )
    raw_text: Mapped[str | None] = mapped_column(Text, nullable=True)
    classification_reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime, default=datetime.utcnow, onupdate=datetime.utcnow
    )

    fixtures: Mapped[list["Fixture"]] = relationship(
        back_populates="document", cascade="all, delete-orphan"
    )
    evidence: Mapped[list["Evidence"]] = relationship(
        back_populates="document", cascade="all, delete-orphan"
    )


class Fixture(Base):
    __tablename__ = "fixtures"

    id: Mapped[str] = mapped_column(String, primary_key=True, default=new_id)
    document_id: Mapped[str] = mapped_column(ForeignKey("documents.id"), nullable=False)
    tag: Mapped[str | None] = mapped_column(String, nullable=True)
    manufacturer_raw: Mapped[str | None] = mapped_column(String, nullable=True)
    manufacturer_normalized: Mapped[str | None] = mapped_column(String, nullable=True)
    model_number_raw: Mapped[str | None] = mapped_column(String, nullable=True)
    model_number_clean_guess: Mapped[str | None] = mapped_column(String, nullable=True)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    fixture_type: Mapped[str | None] = mapped_column(String, nullable=True)
    quantity: Mapped[int | None] = mapped_column(Integer, nullable=True)
    technical_attributes: Mapped[dict] = mapped_column(JSON, default=dict)
    contacts: Mapped[list] = mapped_column(JSON, default=list)
    search_hints: Mapped[list] = mapped_column(JSON, default=list)
    confidence: Mapped[dict] = mapped_column(JSON, default=dict)
    status: Mapped[FixtureStatus] = mapped_column(
        Enum(FixtureStatus), default=FixtureStatus.needs_review, nullable=False
    )
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime, default=datetime.utcnow, onupdate=datetime.utcnow
    )

    document: Mapped[Document] = relationship(back_populates="fixtures")
    evidence: Mapped[list["Evidence"]] = relationship(
        back_populates="fixture", cascade="all, delete-orphan"
    )


class Evidence(Base):
    __tablename__ = "evidence"

    id: Mapped[str] = mapped_column(String, primary_key=True, default=new_id)
    document_id: Mapped[str] = mapped_column(ForeignKey("documents.id"), nullable=False)
    fixture_id: Mapped[str | None] = mapped_column(ForeignKey("fixtures.id"), nullable=True)
    field_name: Mapped[str] = mapped_column(String, nullable=False)
    value: Mapped[str | None] = mapped_column(Text, nullable=True)
    raw_text: Mapped[str] = mapped_column(Text, nullable=False)
    source_file: Mapped[str] = mapped_column(String, nullable=False)
    page: Mapped[int | None] = mapped_column(Integer, nullable=True)
    sheet: Mapped[str | None] = mapped_column(String, nullable=True)
    row: Mapped[int | None] = mapped_column(Integer, nullable=True)
    column: Mapped[str | None] = mapped_column(String, nullable=True)
    inferred: Mapped[bool] = mapped_column(default=False, nullable=False)
    extractor: Mapped[str] = mapped_column(String, default="deterministic", nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)

    document: Mapped[Document] = relationship(back_populates="evidence")
    fixture: Mapped[Fixture | None] = relationship(back_populates="evidence")


class SearchTask(Base):
    __tablename__ = "search_tasks"

    id: Mapped[str] = mapped_column(String, primary_key=True, default=new_id)
    fixture_id: Mapped[str] = mapped_column(ForeignKey("fixtures.id"), nullable=False)
    status: Mapped[SearchTaskStatus] = mapped_column(
        Enum(SearchTaskStatus), default=SearchTaskStatus.queued, nullable=False
    )
    payload: Mapped[dict] = mapped_column(JSON, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)

