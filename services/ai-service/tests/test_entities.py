from __future__ import annotations

from app.extraction.entities import extract_entities
from app.extraction.metadata import extract_metadata


def test_extract_entities_handles_indian_civil_suit_caption_and_signature():
    chunks = [
        {
            "id": "chunk-1",
            "pageNumber": 1,
            "paragraphNumber": 1,
            "text": (
                "IN THE COURT OF THE CIVIL JUDGE, SENIOR DIVISION,\n"
                "AT VARDHANGAD, DISTRICT NANDIPUR, MAHARASHTRA\n"
                "REGULAR CIVIL SUIT NO. 118 OF 2021\n"
                "Rajendra Madhukar Patil\n"
                "Age: 48 years, Occupation: Agriculture,\n"
                "Residing at House No. 27, Village Karanji.\n"
                "... Plaintiff\n"
                "Versus\n"
                "1. Suresh Madhukar Patil\n"
                "Age: 52 years, Occupation: Agriculture,\n"
                "2. Meena Suresh Patil\n"
                "Age: 46 years, Occupation: Household,\n"
                "... Defendants\n"
                "(Delivered on 18 November 2026)"
            ),
        },
        {
            "id": "chunk-2",
            "pageNumber": 2,
            "paragraphNumber": 2,
            "text": (
                "2. The plaintiff was represented by Adv. N. R. Deshmukh. "
                "The defendants were represented by Adv. P. S. Kulkarni. "
                "This court has jurisdiction under Section 9 of the Code of Civil Procedure, 1908. "
                "The objection is subject to civil court adjudication and application of the court fees rules."
            ),
        },
        {
            "id": "chunk-3",
            "pageNumber": 23,
            "paragraphNumber": 109,
            "text": (
                "Pronounced in open Court at Vardhangad on this 18th day of November, 2026.\n"
                "Sd/-\n"
                "(A. V. Deshpande)\n"
                "Civil Judge, Senior Division"
            ),
        },
    ]

    entities = extract_entities(chunks)
    by_type = {}
    for item in entities:
        by_type.setdefault(item["type"], []).append(item["value"])

    assert "Court of the Civil Judge, Senior Division" in by_type["COURT"]
    assert not any("cate" in c.lower() or "cation" in c.lower() for c in by_type["COURT"])
    assert "A. V. Deshpande" in by_type["JUDGE"]
    assert by_type["PARTY"] == ["Rajendra Madhukar Patil", "Suresh Madhukar Patil", "Meena Suresh Patil"]
    assert "Code of Civil Procedure, 1908" in by_type["ACT"]
    assert "Section 9 of the Code of Civil Procedure, 1908" in by_type["SECTION"]
    assert "Adv. N. R. Deshmukh" in by_type["OTHER"]
    assert "Adv. P. S. Kulkarni" in by_type["OTHER"]
    assert "18 November 2026" in by_type["DATE"]


def test_extract_entities_handles_appellate_judges_codes_and_case_references():
    chunks = [
        {
            "id": "chunk-a",
            "pageNumber": 1,
            "paragraphNumber": 1,
            "text": (
                "IN THE SUPREME COURT OF INDIA (ILLUSTRATIVE)\n"
                "AARAV MEHTA ... APPELLANT\n"
                "VERSUS\n"
                "STATE OF MAHARASHTRA ... RESPONDENT\n"
                "JUDGES: JUSTICE N. R. KULKARNI, JUSTICE S. IYER\n"
                "DECIDED ON: 15 MARCH 2024\n"
                "FICTIONAL SAMPLE. The parties, advocates, and court are invented.\n"
                "1. Appeal from the High Court of Bombay rejecting bail under "
                "Section 438 of the Code of Criminal Procedure, 1973 and "
                "Section 482 of the Bharatiya Nagarik Suraksha Sanhita, 2023, "
                "for offences under Sections 420, 406 and 120B of the Indian Penal Code, 1860.\n"
                "Reliance was placed on Siddharam Satlingappa Mhetre v. State of Maharashtra, (2011) 1 SCC 694."
            ),
        }
    ]

    entities = extract_entities(chunks)
    by_type = {}
    for item in entities:
        by_type.setdefault(item["type"], []).append(item["value"])

    assert "Supreme Court of India" in by_type["COURT"]
    assert "High Court of Bombay" in by_type["COURT"]
    assert not any("rejecting" in c.lower() for c in by_type["COURT"])
    assert by_type["JUDGE"] == ["N. R. Kulkarni", "S. Iyer"]
    assert by_type["PARTY"] == ["Aarav Mehta", "State of Maharashtra"]
    assert "Code of Criminal Procedure, 1973" in by_type["ACT"]
    assert "Bharatiya Nagarik Suraksha Sanhita, 2023" in by_type["ACT"]
    assert "Indian Penal Code, 1860" in by_type["ACT"]
    assert "Section 438 of the Code of Criminal Procedure, 1973" in by_type["SECTION"]
    assert "Sections 420, 406 and 120B of the Indian Penal Code, 1860" in by_type["SECTION"]
    assert any("Siddharam Satlingappa Mhetre v. State of Maharashtra" in r for r in by_type["CASE_REFERENCE"])
    assert not by_type.get("OTHER")

    meta = extract_metadata(chunks[0]["text"])
    assert meta["title"] == "Aarav Mehta v. State of Maharashtra"
    assert meta["court"] == "Supreme Court of India"
    assert meta["decision_date"] == "2024-03-15"
    assert meta["judges"] == ["N. R. Kulkarni", "S. Iyer"]
    assert meta["advocates"] == []
