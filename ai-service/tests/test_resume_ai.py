import unittest
from app.services.resume_ai import analyze_resume, detect_skills, match_resume, scrub_for_job_relevance

class ResumeAITests(unittest.TestCase):
    def test_extracts_catalogued_skills(self):
        skills = detect_skills('Built a React and Node.js application using TypeScript, Python, PostgreSQL and Docker.')
        self.assertIn('react', skills)
        self.assertIn('python', skills)
        self.assertIn('postgresql', skills)

    def test_analysis_labels_estimates_and_limitations(self):
        data = analyze_resume('Education\nBCA Computer Applications\nProjects\nBuilt a Python project using React and SQL.')
        self.assertIn('python', data['skills'])
        self.assertIn('education', data['sectionsDetected'])
        self.assertTrue(data['limitations'])

    def test_identity_lines_are_removed_before_matching(self):
        raw = 'Alex Example\nalex@example.com\nPhone: 9999999999\nLocation: Patna\nProjects\nBuilt a React application with Python and SQL.'
        cleaned = scrub_for_job_relevance(raw)
        self.assertNotIn('alex@example.com', cleaned)
        self.assertNotIn('Patna', cleaned)
        self.assertIn('React', cleaned)

    def test_match_returns_evidence_and_missing_skills(self):
        text = 'Resume header\ncontact line\nprofile line\nsummary\nProjects\nBuilt applications using Python, React and SQL.'
        result = match_resume(text, {'title': 'Python developer', 'description': 'Build APIs', 'requiredSkills': ['Python', 'React', 'Docker'], 'optionalSkills': ['AWS']})
        self.assertGreaterEqual(result['score'], 0)
        self.assertLessEqual(result['score'], 100)
        self.assertIn('docker', result['evidence']['missingRequiredSkills'])
        self.assertIn('python', result['evidence']['matchedRequiredSkills'])

if __name__ == '__main__':
    unittest.main()
