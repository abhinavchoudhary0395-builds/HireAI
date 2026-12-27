from fastapi import FastAPI
from app.routes.health import router as health_router
from app.routes.ai import router as ai_router

app = FastAPI(title='HireAI AI Service', version='0.5.0', description='Private resume extraction and explainable job matching service')
app.include_router(health_router, prefix='/health', tags=['health'])
app.include_router(ai_router, prefix='/internal', tags=['internal-ai'])
