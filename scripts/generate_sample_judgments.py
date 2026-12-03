"""Generate clearly-labelled fictional judgment PDFs for local development/testing.

These documents are NOT real judgments and must never be presented as legal
authority. They exist so the extraction, chunking, embedding, retrieval and
citation pipeline can be exercised end to end on a developer machine.
"""

from pathlib import Path

import fitz

OUTPUT_DIR = Path(__file__).resolve().parents[1] / "samples"

DOCUMENTS = [
    {
        "filename": "sample-anticipatory-bail.pdf",
        "pages": [
            [
                "IN THE SUPREME COURT OF INDIA (ILLUSTRATIVE)\nCRIMINAL APPEAL NO. 0001 OF 2024 (FICTIONAL)\nAARAV MEHTA ... APPELLANT\nVERSUS\nSTATE OF MAHARASHTRA ... RESPONDENT\nJUDGES: JUSTICE N. R. KULKARNI, JUSTICE S. IYER\nDECIDED ON: 15 MARCH 2024",
                "FICTIONAL SAMPLE. This judgment was written for software testing. The parties, advocates, case number and court are invented. It is not a reportable decision and must not be cited as authority.",
                "1. This appeal arises from an order of the High Court of Bombay rejecting the appellant's application under Section 438 of the Code of Criminal Procedure, 1973 (corresponding to Section 482 of the Bharatiya Nagarik Suraksha Sanhita, 2023). The appellant apprehends arrest in connection with First Information Report No. 112 of 2023 registered at the Economic Offences Wing, Mumbai, for offences punishable under Sections 420, 406 and 120B of the Indian Penal Code, 1860.",
                "2. The complainant alleges that the appellant, while acting as a director of a non-banking finance company, induced investors to deposit funds on representations of assured returns. It is alleged that approximately Rs. 4.2 crore was collected from 37 investors between January 2021 and June 2022 and that repayments ceased after the appellant resigned from the board in August 2022.",
            ],
            [
                "3. Learned counsel for the appellant submits that the dispute is essentially civil in nature and that the complainant has already initiated proceedings before the National Company Law Tribunal for oppression and mismanagement. It is argued that the appellant has cooperated with the investigation, appeared before the investigating officer on four occasions, and produced the complete books of accounts for the relevant period.",
                "4. Counsel further submits that no custodial interrogation is required because the documentary evidence is already in the possession of the investigating agency and the appellant is not alleged to have tampered with records. Reliance is placed on the principle that the power under Section 438 is discretionary and must be exercised where the accused is not a flight risk and the investigation does not require custody.",
                "5. The respondent opposes the appeal. Learned counsel for the State submits that the appellant was the controlling mind of the company, that funds were diverted to entities controlled by his family members, and that two co-accused have not yet been traced. It is contended that the appellant's resignation was a device to distance himself from the transactions and that his custodial interrogation is necessary to identify the ultimate beneficiaries of the transfers.",
            ],
            [
                "6. We have considered the material placed before us. The allegations are serious and concern public money. However, seriousness alone is not a sufficient reason to deny anticipatory bail where the accused has cooperated, the evidence is documentary, and no allegation of witness intimidation is made out.",
                "7. The appellant has disclosed his residential address, surrendered his passport, and undertaken to appear before the investigating officer as and when required. The investigating agency has already examined the books of accounts and the bank statements. No material has been placed on record to show that the appellant attempted to influence witnesses or destroy evidence during the period between the registration of the FIR and the filing of this appeal.",
                "8. In the circumstances, the appeal is allowed. In the event of arrest, the appellant shall be released on bail on furnishing a personal bond of Rs. 50,000 with two solvent sureties of the like amount, subject to the conditions that he shall (i) cooperate with the investigation, (ii) not leave India without permission, and (iii) not contact the complainant or the witnesses. The observations in this order are limited to the question of bail and shall not affect the merits of the trial.",
            ],
        ],
    },
    {
        "filename": "sample-cheque-dishonour.pdf",
        "pages": [
            [
                "IN THE HIGH COURT OF KERALA AT ERNAKULAM (ILLUSTRATIVE)\nCRIMINAL APPEAL NO. 245 OF 2023 (FICTIONAL)\nPRIYA NAIR ... APPELLANT\nVERSUS\nUNION TRADING COMPANY ... RESPONDENT\nJUDGE: JUSTICE M. MENON\nDECIDED ON: 8 NOVEMBER 2023",
                "FICTIONAL SAMPLE. This judgment was written for software testing. The parties, court and case number are invented. It is not a reportable decision and must not be cited as authority.",
                "1. This appeal challenges the acquittal of the respondent under Section 138 of the Negotiable Instruments Act, 1881. The appellant had supplied textile goods to the respondent and received a cheque dated 12 January 2023 for Rs. 8,75,000 drawn on a scheduled bank. The cheque was presented on 20 January 2023 and returned unpaid for insufficient funds.",
                "2. The appellant issued a statutory demand notice on 28 January 2023, which was served on the respondent on 2 February 2023. The respondent did not pay within fifteen days. The complaint was filed on 25 March 2023. The trial court acquitted the respondent on the ground that the complaint was barred by limitation because it was filed more than thirty days after the cause of action arose.",
            ],
            [
                "3. Section 138 read with Section 142 of the Negotiable Instruments Act requires a complaint to be made within one month of the date on which the cause of action arises. The cause of action arises on the expiry of fifteen days from the date of receipt of the demand notice, if payment is not made within that period.",
                "4. The notice was served on 2 February 2023. The fifteen-day period expired on 17 February 2023. The one-month limitation period therefore commenced on 18 February 2023 and ended on 17 March 2023. The complaint filed on 25 March 2023 was, on the face of the record, beyond the period prescribed by Section 142(1)(b).",
                "5. Learned counsel for the appellant submits that the delay was caused by the illness of the complainant's authorised representative and that the trial court ought to have considered the application for condonation of delay under the proviso to Section 142. The record shows that no such application was filed and no evidence was led to explain the delay.",
            ],
            [
                "6. The proviso to Section 142 permits the court to take cognizance of a complaint after the prescribed period if the complainant satisfies the court that there was sufficient cause for not making the complaint within that period. The discretion is real but must be exercised on material, not on an oral explanation advanced for the first time in appeal.",
                "7. We are unable to accept the submission that the limitation period should be computed from the date of the appellant's internal accounts or from the date on which the bank returned the cheque a second time. The statute fixes the starting point with reference to the notice and the expiry of the fifteen-day period, and that starting point cannot be displaced by the complainant's internal processes.",
                "8. The appeal is dismissed. The acquittal is confirmed, though for the reasons given in this judgment rather than those adopted by the trial court. The dismissal is confined to the complaint as filed and does not bar a fresh complaint in accordance with law if the appellant is advised that a fresh cause of action has arisen. No order as to costs.",
            ],
        ],
    },
    {
        "filename": "sample-circumstantial-evidence.pdf",
        "pages": [
            [
                "IN THE HIGH COURT OF KARNATAKA AT BENGALURU (ILLUSTRATIVE)\nCRIMINAL APPEAL NO. 788 OF 2022 (FICTIONAL)\nROHAN DESHMUKH ... APPELLANT\nVERSUS\nSTATE OF KARNATAKA ... RESPONDENT\nJUDGES: JUSTICE K. RAO, JUSTICE A. SHETTY\nDECIDED ON: 19 SEPTEMBER 2023",
                "FICTIONAL SAMPLE. This judgment was written for software testing. The parties, court and case number are invented. It is not a reportable decision and must not be cited as authority.",
                "1. This appeal is directed against the conviction of the appellant for the murder of his business partner, recorded by the Sessions Court, Bengaluru, on the basis of circumstantial evidence. The prosecution case rests on four circumstances: motive arising from a financial dispute, the last seen evidence of the deceased in the appellant's company, the recovery of a bloodstained weapon from the appellant's warehouse, and the appellant's alleged false explanation regarding his whereabouts.",
                "2. The deceased was last seen on the evening of 4 May 2021. His body was recovered from a lake on the outskirts of the city on 6 May 2021. The post-mortem report opined that death was caused by blunt force trauma to the head and that the body had been in water for approximately thirty-six to forty-eight hours.",
            ],
            [
                "3. The last seen witness, PW-4, stated that he saw the deceased enter the appellant's warehouse at about 7:30 p.m. on 4 May 2021. In cross-examination, PW-4 admitted that he did not see the appellant at the warehouse and that his statement was recorded for the first time on 20 May 2021, more than two weeks after the incident.",
                "4. The recovery of the weapon was made on 9 May 2021 from a warehouse that was used by nine different traders. The seizure memo does not record who produced the weapon, and the investigating officer admitted that the key to the warehouse was available with the caretaker and with several traders. The serological report found blood group 'O' on the weapon, which is the blood group of the deceased but is also shared by a large portion of the population.",
                "5. The appellant's explanation that he was at his residence on the evening of 4 May 2021 was supported by his wife, whose testimony the trial court discarded as interested. The prosecution did not place on record the call detail records that could have corroborated or contradicted the appellant's location, although such records were admittedly collected during the investigation.",
            ],
            [
                "6. The settled principle is that where the prosecution relies on circumstantial evidence, the circumstances must form a complete chain that excludes every reasonable hypothesis consistent with the innocence of the accused. The burden is not discharged by showing that the accused had a motive or that he was one of several persons who had access to the place from which an object was recovered.",
                "7. In the present case, the last seen evidence does not establish that the appellant was present with the deceased. The recovery is ambiguous because the warehouse was shared and the seizure memo does not identify the person who produced the weapon. The false explanation, even if accepted as false, cannot by itself take the place of proof of the circumstances that are required to complete the chain.",
                "8. The appeal is allowed. The conviction and sentence are set aside and the appellant is acquitted. The appellant shall be released forthwith unless he is required in connection with any other case. The judgment is confined to the evidence on record in this appeal and does not express any opinion on the culpability of any other person.",
            ],
        ],
    },
]


def build() -> None:
    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
    for document in DOCUMENTS:
        pdf = fitz.open()
        for page_index, paragraphs in enumerate(document["pages"]):
            page = pdf.new_page(width=595, height=842)
            y = 56.0
            for paragraph in paragraphs:
                rect = fitz.Rect(56, y, 539, y + 140)
                page.insert_textbox(
                    rect,
                    paragraph,
                    fontsize=10.5,
                    fontname="Times-Roman",
                    lineheight=1.32,
                    align=3,
                )
                y += 142
            page.insert_textbox(
                fitz.Rect(56, 800, 539, 820),
                f"Fictional sample for software testing — page {page_index + 1} of {len(document['pages'])}",
                fontsize=8,
                fontname="Helvetica-Oblique",
                align=1,
            )
        target = OUTPUT_DIR / document["filename"]
        pdf.set_metadata({"title": document["filename"], "author": "Fictional test fixture"})
        pdf.save(target)
        pdf.close()
        print(f"wrote {target}")


if __name__ == "__main__":
    build()
