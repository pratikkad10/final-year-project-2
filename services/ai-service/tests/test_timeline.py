from __future__ import annotations

from app.extraction.metadata import parse_date, parse_date_with_precision
from app.extraction.timeline import extract_timeline


def test_parse_date_with_precision_supports_indian_legal_formats():
    assert parse_date_with_precision("18th day of November, 2026") == ("2026-11-18", "day")
    assert parse_date_with_precision("15 Mar 2024") == ("2024-03-15", "day")
    assert parse_date_with_precision("19 Sept 2023") == ("2023-09-19", "day")
    assert parse_date_with_precision("March 15, 2024") == ("2024-03-15", "day")
    assert parse_date_with_precision("14.06.2019") == ("2019-06-14", "day")
    assert parse_date_with_precision("2024-03-15") == ("2024-03-15", "day")
    assert parse_date_with_precision("January 2021", allow_month_only=True) == ("2021-01-01", "month")
    assert parse_date_with_precision("August 2022", allow_month_only=True) == ("2022-08-01", "month")
    assert parse_date("January 2021") is None


def test_extract_timeline_handles_legal_abbreviations_month_year_and_multi_date_sentences():
    chunks = [
        {
            "id": "c1",
            "pageNumber": 1,
            "text": (
                "FICTIONAL SAMPLE DOCUMENT - NOT A REAL COURT RECORD\n"
                "R.C.S. No. 118 of 2021 | Page 1\n"
                "IN THE SUPREME COURT OF INDIA\n"
                "JUDGES: JUSTICE N. R. KULKARNI, JUSTICE S. IYER\n"
                "DECIDED ON: 15 MARCH 2024\n"
                "FICTIONAL SAMPLE. This judgment was written for software testing. "
                "The parties, advocates and court are invented. It is not a reportable decision.\n"
                "1. The appeal concerns FIR No. 112 of 2023 under the Indian Penal Code, 1860.\n"
                "It is alleged that approximately Rs. 4.2 crore was collected from 37 investors between "
                "January 2021 and June 2022 and that repayments ceased after the appellant resigned from the board in August 2022."
            ),
        },
        {
            "id": "c2",
            "pageNumber": 2,
            "text": (
                "R.C.S. No. 118 of 2021 | Page 2\n"
                "2. Defendant No. 1 resides at Gat No. 214. "
                "The parties agree that Madhukar died on 3 February 2010 and that his wife, "
                "Shantabai Madhukar Patil, had predeceased him on 17 September 2006.\n"
                "Defendant No. 1 executed a registered sale deed dated 14 June 2019 in favour of Defendant No. 2."
            ),
        },
        {
            "id": "c3",
            "pageNumber": 2,
            "text": (
                "Defendant No. 1 executed a registered sale deed dated 14 June 2019 in favour of Defendant No. 2.\n"
                "Pronounced in open Court on this 18th day of November, 2026."
            ),
        },
    ]

    events = extract_timeline(chunks)
    dates = [e["eventDate"] for e in events]

    assert dates == sorted(dates)
    assert "2006-09-17" in dates
    assert "2010-02-03" in dates
    assert "2019-06-14" in dates
    assert "2021-01-01" in dates
    assert "2022-06-01" in dates
    assert "2022-08-01" in dates
    assert "2024-03-15" in dates
    assert "2026-11-18" in dates

    # Sale deed repeated in chunk overlap must appear once, without truncation at `No.`
    june_2019 = [e for e in events if e["eventDate"] == "2019-06-14"]
    assert len(june_2019) == 1
    assert "Defendant No. 1 executed a registered sale deed dated 14 June 2019 in favour of Defendant No. 2." == june_2019[0]["description"]

    # Decided header must not pull `IYER` or boilerplate disclaimer
    decided = [e for e in events if e["eventDate"] == "2024-03-15"][0]
    assert decided["description"] == "Decided on: 15 March 2024"

    # Secondary clause in multi-date sentence isolates cleanly
    aug_2022 = [e for e in events if e["eventDate"] == "2022-08-01"][0]
    assert aug_2022["description"] == "Repayments ceased after the appellant resigned from the board in August 2022."
