# Compliance Draft: DPDP Act (2023) & NABL (ISO 15189:2022)

> **Status: DRAFT.** This document outlines technical controls present in LabSmart and items that **must** be reviewed and approved by qualified legal, privacy, and laboratory quality personnel before clinical launch.

## 1. DPDP Act (India, 2023) Checklist

### Controls implemented in code
- Role-based access control and doctor-to-patient scoping across patient, order, prescription, and report endpoints.
- Immutable audit logs (`AuditLog`) for patient, order, prescription, sample, result, and report actions.
- Structured request logging excludes request bodies, cookies, query strings, and PHI.
- Full SHA-256 hashing of refresh tokens with rotation, reuse detection, and logout revocation.
- Login lockout and optional TOTP MFA support.

### Requires qualified legal / privacy review
- [ ] Consent capture, notice wording, and withdrawal workflow for diagnostic processing and report sharing.
- [ ] Retention and secure deletion schedules for clinical records, audit logs, and backups (aligned with medical record laws).
- [ ] Data principal rights process (access, correction, erasure requests).
- [ ] Breach notification SLA and escalation contacts (DPB / affected individuals).
- [ ] Data residency confirmation for PostgreSQL, object storage, backups, and any third-party processors.
- [ ] Historical git repository check: verify `Result-Entry/attachments/*.docx` contains no real patient data.

## 2. NABL (ISO 15189:2022) Traceability & QC Checklist

### Controls implemented in code
- Unique sample barcodes and `SampleEvent` chain-of-custody records (`COLLECTED`, `RECEIVED`, `REJECTED`).
- Sequential, collision-free lab order numbers (`lab_order_number_seq`).
- Explicit `UNVERIFIED` result flag whenever no age/sex-matched reference interval is configured.
- Pathologist-only authorization (`LAB_SUPERVISOR` / `SUPER_ADMIN`) separate from technical entry and validation.
- Versioned amendments requiring an explicit reason (`ResultVersion`, `ReportVersion`).
- PDF reports include SHA-256 checksums (`X-Checksum-Sha256`) and immutable version tracking.

### Requires qualified pathologist / quality manager review
- [ ] Validate and approve every biological reference interval and critical value threshold before removing `[UNVERIFIED]` markers.
- [ ] Define internal QC (IQC) schedule, Westgard rules, Levey-Jennings review, and EQAS participation (persisted QC API pending).
- [ ] Approve electronic signature policy and pathologist registration number display on official PDF reports.
- [ ] Approve sample rejection criteria, critical-value read-back communication logs, and TAT SLA targets.
- [ ] Confirm mandatory MFA enforcement for all laboratory staff accounts prior to go-live.
