import os
from fastapi import APIRouter, UploadFile, File, Header, HTTPException
from pydantic import BaseModel, Field
from app.services.resume_ai import extract_text, analyze_resume, match_resume, suggestions

router = APIRouter()
API_KEY = os.getenv('AI_SERVICE_API_KEY', 'local-development-key')

def verify_key(key: str | None):
    if not key or key != API_KEY:
        raise HTTPException(status_code=401, detail='Invalid service credentials')

class MatchRequest(BaseModel):
    resumeText: str = Field(min_length=40, max_length=100000)
    job: dict

@router.post('/analyze')
async def analyze(file: UploadFile = File(...), x_api_key: str | None = Header(default=None)):
    verify_key(x_api_key)
    filename = file.filename or 'resume.pdf'
    content = await file.read(12 * 1024 * 1024 + 1)
    if len(content) > 12 * 1024 * 1024:
        raise HTTPException(status_code=413, detail='Resume exceeds AI service limit')
    try:
        text = extract_text(filename, content)
        data = analyze_resume(text)
        return {'success': True, 'data': {'text': text, 'analysis': data, 'suggestions': suggestions(data)}}
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc))
    except Exception:
        raise HTTPException(status_code=422, detail='Unable to extract this resume. Check that the file is a valid PDF or DOCX.')

@router.post('/match')
async def match(payload: MatchRequest, x_api_key: str | None = Header(default=None)):
    verify_key(x_api_key)
    try:
        result = match_resume(payload.resumeText, payload.job)
        return {'success': True, 'data': result}
    except Exception:
        raise HTTPException(status_code=422, detail='Unable to calculate a match for this resume and job')
