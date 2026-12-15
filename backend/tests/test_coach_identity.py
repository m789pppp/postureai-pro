"""
The AI coach must never be told it is a clinician.

backend.py's coach prompt said "You are not a doctor, physiotherapist or
licensed clinician" and, two lines later, "IDENTITY: You are a certified
ergonomics consultant and clinical physiotherapy specialist". Other prompts
opened with "You are a certified occupational physiotherapist (COPT)" and
"You are a senior physiotherapist". A model given those roles can tell users
it holds a qualification it does not have.
"""
import os
import re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = open(os.path.join(ROOT, "backend.py"), encoding="utf-8").read()

CLINICIAN_ROLE = re.compile(
    r"You are (?:a|an) (?:certified|licensed|senior|clinical|occupational)?\s*"
    r"(?:occupational )?(?:physiotherapist|physical therapist|doctor|"
    r"occupational health specialist|ergonomics consultant)",
    re.IGNORECASE,
)


def test_no_prompt_casts_the_model_as_a_clinician():
    hits = CLINICIAN_ROLE.findall(SRC)
    assert hits == [], hits


def test_no_certified_identity_line():
    assert "certified ergonomics consultant" not in SRC
    assert "clinical physiotherapy specialist" not in SRC
    assert "(COPT)" not in SRC
