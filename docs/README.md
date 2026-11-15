# /docs — Fee Guide Source Files

Drop the clinic's source documents here before running `ingest.py`.

**Accepted formats:**
- `.pdf` — extracted page-by-page via `pypdf`
- `.txt` — read as plain text (UTF-8)

**Recommended inputs:**
- `fee_guide.pdf` — the full price list (must contain exact prices)
- `about.txt` — clinic description, staff bios, opening hours
- `policies.txt` — cancellations, insurance, payment terms

**Notes:**
- The chunker splits on paragraph breaks first, then by sentence if a
  paragraph exceeds 600 chars.
- Every chunk is prefixed with `[Source Document: <filename>]` so the
  LLM can cite the source — this is what powers the (hidden, Low-Tier)
  sources metadata and the `[Source Document:` jailbreak guard in
  `api.py`.
- Re-running `ingest.py` wipes and rebuilds the Chroma collection. It
  aborts safely if the folder is empty, so you can't accidentally
  destroy a live DB.
