from __future__ import annotations
import io, re, os
from typing import Any
import fitz
from docx import Document
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.metrics.pairwise import cosine_similarity

SKILL_CATALOG = {
    'python': ['python'], 'javascript': ['javascript', ' js '], 'typescript': ['typescript'],
    'java': ['java'], 'c': [' c ', 'c programming'], 'c++': ['c++'], 'c#': ['c#', 'c sharp'],
    'react': ['react', 'react.js', 'reactjs'], 'node.js': ['node.js', 'nodejs'], 'express': ['express.js', 'express'],
    'html': ['html', 'html5'], 'css': ['css', 'css3', 'tailwind'], 'sql': ['sql', 'mysql', 'postgresql', 'oracle sql'],
    'mongodb': ['mongodb', 'mongo db'], 'postgresql': ['postgresql', 'postgres'], 'git': ['git', 'github'],
    'docker': ['docker'], 'aws': ['aws', 'amazon web services'], 'azure': ['azure'], 'machine learning': ['machine learning', ' scikit-learn', 'sklearn'],
    'pandas': ['pandas'], 'numpy': ['numpy'], 'fastapi': ['fastapi'], 'django': ['django'], 'flask': ['flask'],
    'rest api': ['rest api', 'restful'], 'communication': ['communication', 'presentation'], 'problem solving': ['problem solving']
}

def extract_text(filename: str, content: bytes) -> str:
    lower = filename.lower()
    if lower.endswith('.pdf'):
        with fitz.open(stream=content, filetype='pdf') as pdf:
            text = '\n'.join(page.get_text('text') for page in pdf)
    elif lower.endswith('.docx'):
        doc = Document(io.BytesIO(content))
        text = '\n'.join(p.text for p in doc.paragraphs)
        for table in doc.tables:
            for row in table.rows:
                text += '\n' + ' | '.join(cell.text for cell in row.cells)
    else:
        raise ValueError('Only PDF and DOCX resumes are supported')
    text = re.sub(r'[ \t]+', ' ', text)
    text = re.sub(r'\n{3,}', '\n\n', text).strip()
    if len(text) < 40:
        raise ValueError('Not enough selectable text was found. This may be a scanned PDF; OCR is not enabled.')
    if len(text) > 100_000:
        text = text[:100_000]
    return text

def detect_skills(text: str) -> list[str]:
    normalized = ' ' + re.sub(r'[^a-zA-Z0-9+#. ]', ' ', text.lower()) + ' '
    found = []
    for skill, aliases in SKILL_CATALOG.items():
        if any(alias in normalized for alias in aliases):
            found.append(skill)
    return sorted(found)

def analyze_resume(text: str) -> dict[str, Any]:
    lines = [re.sub(r'\s+', ' ', x).strip(' •|-') for x in text.splitlines() if x.strip()]
    email = re.search(r'\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b', text, re.I)
    phone = re.search(r'(?<!\d)(?:\+?\d[\d ()-]{8,}\d)(?!\d)', text)
    skills = detect_skills(text)
    sections = {}
    headings = {'education': r'education|academic', 'experience': r'experience|employment|work history', 'projects': r'projects?', 'certifications': r'certifications?|courses'}
    for key, pattern in headings.items():
        sections[key] = any(re.search(rf'^\s*(?:{pattern})\s*:?\s*$', line, re.I) for line in lines)
    # Deliberately leave duration unestimated until date ranges can be
    # reliably separated from education and overlapping roles.
    experience_years = None
    return {
        'contact': {'email': email.group(0) if email else None, 'phone': phone.group(0).strip() if phone else None},
        'skills': skills,
        'experienceYearsEstimate': experience_years,
        'sectionsDetected': sections,
        'educationKeywords': [x for x in ['bca','b.tech','b.e.','mca','m.tech','mba','bachelor','master','diploma'] if x in text.lower()],
        'certificationMentions': len(re.findall(r'\b(certified|certification|certificate)\b', text, re.I)),
        'highlights': lines[:8],
        'limitations': ['Resume parsing can miss information or misread formatting.', 'Employment duration is not estimated because resume dates can overlap or refer to education.', 'Review extracted details before using them.']
    }

def semantic_score(resume_text: str, job_text: str) -> tuple[float, str]:
    global _model, _model_attempted
    if not globals().get('_model_attempted', False):
        _model_attempted = True
        try:
            from sentence_transformers import SentenceTransformer
            _model = SentenceTransformer(os.getenv('AI_EMBEDDING_MODEL', 'sentence-transformers/all-MiniLM-L6-v2'))
        except Exception:
            _model = None
    if globals().get('_model') is not None:
        try:
            vectors = _model.encode([resume_text[:12000], job_text[:12000]], normalize_embeddings=True)
            return max(0.0, min(1.0, float(vectors[0] @ vectors[1]))), 'sentence-transformers/all-MiniLM-L6-v2'
        except Exception:
            _model = None
    vectorizer = TfidfVectorizer(stop_words='english', ngram_range=(1, 2), max_features=6000)
    matrix = vectorizer.fit_transform([resume_text[:12000], job_text[:12000]])
    return float(cosine_similarity(matrix[0:1], matrix[1:2])[0][0]), 'tfidf-fallback'

def scrub_for_job_relevance(text: str) -> str:
    """Remove obvious identity/contact/demographic material before similarity scoring."""
    lines = text.splitlines()
    cleaned = []
    sensitive_line = re.compile(r'\b(name|email|phone|mobile|contact|address|location|date of birth|dob|age|gender|sex|marital status|nationality|religion|caste|race|photo|pronouns)\b', re.I)
    for index, line in enumerate(lines):
        # Resume headers commonly contain name and contact details; omit the first few lines.
        if index < 4:
            continue
        if sensitive_line.search(line):
            continue
        line = re.sub(r'\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b', ' ', line, flags=re.I)
        line = re.sub(r'https?://\S+|www\.\S+', ' ', line, flags=re.I)
        line = re.sub(r'(?<!\d)(?:\+?\d[\d ()-]{8,}\d)(?!\d)', ' ', line)
        cleaned.append(line)
    return '\n'.join(cleaned)[:100_000]

def match_resume(resume_text: str, job: dict[str, Any]) -> dict[str, Any]:
    required = sorted({str(x).strip().lower() for x in job.get('requiredSkills', []) if str(x).strip()})
    optional = sorted({str(x).strip().lower() for x in job.get('optionalSkills', []) if str(x).strip()})
    found = set(detect_skills(scrub_for_job_relevance(resume_text)))
    # Match aliases conservatively: exact normalized skill names only.
    def canonical(value: str) -> str:
        normalized = ' ' + re.sub(r'[^a-zA-Z0-9+#. ]', ' ', value.lower()) + ' '
        for skill, aliases in SKILL_CATALOG.items():
            if value.lower() == skill or any(alias in normalized for alias in aliases):
                return skill
        return value.lower().strip()
    found_canonical = {canonical(x) for x in found}
    matched_required = [x for x in required if canonical(x) in found_canonical]
    missing_required = [x for x in required if x not in matched_required]
    matched_optional = [x for x in optional if canonical(x) in found_canonical]
    job_text = ' '.join([job.get('title',''), job.get('description',''), ' '.join(required), ' '.join(optional)])
    relevance_text = scrub_for_job_relevance(resume_text)
    semantic, model = semantic_score(relevance_text or ' ', job_text)
    skill_ratio = len(matched_required) / max(1, len(required))
    score = round((skill_ratio * 65 + semantic * 35) if required else semantic * 100)
    score = max(0, min(100, score))
    return {
        'score': score,
        'modelVersion': model,
        'breakdown': {'requiredSkillAlignment': round(skill_ratio * 100), 'semanticRelevance': round(semantic * 100), 'requiredSkillsCount': len(required), 'matchedRequiredSkillsCount': len(matched_required)},
        'evidence': {'matchedRequiredSkills': matched_required, 'missingRequiredSkills': missing_required, 'matchedOptionalSkills': matched_optional, 'resumeSkillsDetected': sorted(found)},
        'explanation': 'The score combines explicit required-skill overlap (65%) and text relevance (35%). It is a review aid, not a probability of job success.' if required else 'No required skills were configured; the score reflects text relevance only.',
        'limitations': ['The resume may omit skills the candidate has.', 'Keyword and semantic similarity do not verify proficiency.', 'Do not use this score as an automatic rejection or selection rule.']
    }

def suggestions(analysis: dict[str, Any], job: dict[str, Any] | None = None) -> list[str]:
    items = []
    sections = analysis.get('sectionsDetected', {})
    for key, label in [('experience','work experience'),('projects','projects'),('education','education'),('certifications','certifications')]:
        if not sections.get(key): items.append(f'Consider adding a clearly labelled {label} section if it is relevant to your background.')
    if not analysis.get('skills'): items.append('Add a concise skills section using technologies you can genuinely demonstrate.')
    if job:
        missing = sorted(set(x.lower() for x in job.get('requiredSkills', [])) - set(analysis.get('skills', [])))
        if missing: items.append('If you have practical experience with these job requirements, make that evidence clearer: ' + ', '.join(missing[:8]) + '.')
    items.append('Use measurable outcomes in project and experience bullets, and keep every claim accurate.')
    return items[:8]
