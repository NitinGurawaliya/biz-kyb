# Sanctions data (not committed)

Put these two files here before T15 runs:

- `sdn.csv` — OFAC Specially Designated Nationals list (US Treasury, public). Download the SDN list in CSV format from the OFAC Sanctions List Service.
- `un_consolidated.xml` — UN Security Council Consolidated Sanctions List (public). Download the XML version from the UN Security Council sanctions site.

If either file is missing, T15 makes signals S1/S2 return UNKNOWN and the rest of the product still works.
