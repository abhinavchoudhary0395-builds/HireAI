from datetime import datetime, timezone
from fastapi import APIRouter

router = APIRouter()

@router.get("")
def health() -> dict[str, str | bool]:
    return {
        "success": True,
        "service": "hireai-ai",
        "status": "ok",
        "timestamp": datetime.now(timezone.utc).isoformat(),
    }
