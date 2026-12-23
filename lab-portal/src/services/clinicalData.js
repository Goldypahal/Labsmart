/**
 * Comprehensive Clinical Reference Data & Structured Diagnostic Panels
 * Aligned with NABL and Standard Hospital Laboratory Information Systems (LIMS).
 */

export const TEST_CATALOG = [
  {
    id: 'CBC',
    name: 'Complete Blood Count (CBC) with Differential',
    category: 'Hematology',
    sampleType: 'Whole Blood (EDTA)',
    fastingRequired: false,
    tatHours: 4,
    price: 350,
    parameters: [
      { name: 'Hemoglobin', unit: 'g/dL', min: 13.0, max: 17.0, criticalLow: 7.0, criticalHigh: 20.0 },
      { name: 'Total Leukocyte Count (WBC)', unit: '/uL', min: 4000, max: 11000, criticalLow: 2000, criticalHigh: 30000 },
      { name: 'Platelet Count', unit: '/uL', min: 150000, max: 450000, criticalLow: 50000, criticalHigh: 800000 },
      { name: 'RBC Count', unit: 'mil/uL', min: 4.5, max: 5.9 },
      { name: 'Packed Cell Volume (PCV/Hematocrit)', unit: '%', min: 40, max: 50 },
      { name: 'Mean Corpuscular Volume (MCV)', unit: 'fL', min: 80, max: 100 },
      { name: 'Neutrophils', unit: '%', min: 40, max: 70 },
      { name: 'Lymphocytes', unit: '%', min: 20, max: 40 },
    ],
  },
  {
    id: 'LFT',
    name: 'Liver Function Test (LFT) Comprehensive Panel',
    category: 'Biochemistry',
    sampleType: 'Serum (SST/Gold Top)',
    fastingRequired: true,
    tatHours: 6,
    price: 750,
    parameters: [
      { name: 'Bilirubin Total', unit: 'mg/dL', min: 0.2, max: 1.2, criticalHigh: 15.0 },
      { name: 'Bilirubin Direct', unit: 'mg/dL', min: 0.0, max: 0.3 },
      { name: 'SGOT / AST', unit: 'U/L', min: 10, max: 40, criticalHigh: 500 },
      { name: 'SGPT / ALT', unit: 'U/L', min: 10, max: 45, criticalHigh: 500 },
      { name: 'Alkaline Phosphatase (ALP)', unit: 'U/L', min: 44, max: 147 },
      { name: 'Total Protein', unit: 'g/dL', min: 6.0, max: 8.3 },
      { name: 'Serum Albumin', unit: 'g/dL', min: 3.5, max: 5.5 },
    ],
  },
  {
    id: 'KFT',
    name: 'Kidney Function Test (KFT / RFT) Panel',
    category: 'Biochemistry',
    sampleType: 'Serum (SST/Gold Top)',
    fastingRequired: false,
    tatHours: 4,
    price: 650,
    parameters: [
      { name: 'Serum Creatinine', unit: 'mg/dL', min: 0.6, max: 1.2, criticalHigh: 5.0 },
      { name: 'Blood Urea Nitrogen (BUN)', unit: 'mg/dL', min: 7.0, max: 20.0 },
      { name: 'Serum Urea', unit: 'mg/dL', min: 15.0, max: 45.0, criticalHigh: 100.0 },
      { name: 'Serum Uric Acid', unit: 'mg/dL', min: 3.5, max: 7.2 },
      { name: 'Estimated GFR (eGFR)', unit: 'mL/min/1.73m²', min: 90, max: 130 },
    ],
  },
  {
    id: 'LIPID',
    name: 'Lipid Profile (Coronary Risk Assessment)',
    category: 'Biochemistry',
    sampleType: 'Serum (12h Fasting)',
    fastingRequired: true,
    tatHours: 6,
    price: 550,
    parameters: [
      { name: 'Total Cholesterol', unit: 'mg/dL', min: 125, max: 200, criticalHigh: 300 },
      { name: 'Triglycerides', unit: 'mg/dL', min: 50, max: 150, criticalHigh: 500 },
      { name: 'HDL Cholesterol (Good)', unit: 'mg/dL', min: 40, max: 60 },
      { name: 'LDL Cholesterol (Bad)', unit: 'mg/dL', min: 0, max: 100 },
      { name: 'VLDL Cholesterol', unit: 'mg/dL', min: 5, max: 30 },
      { name: 'Chol / HDL Ratio', unit: 'Ratio', min: 3.0, max: 5.0 },
    ],
  },
  {
    id: 'HBA1C',
    name: 'HbA1c (Glycosylated Hemoglobin) with eAG',
    category: 'Special Chemistry',
    sampleType: 'Whole Blood (EDTA)',
    fastingRequired: false,
    tatHours: 3,
    price: 450,
    parameters: [
      { name: 'HbA1c Concentration', unit: '%', min: 4.0, max: 5.6, criticalHigh: 10.0 },
      { name: 'Estimated Average Glucose', unit: 'mg/dL', min: 68, max: 114 },
    ],
  },
  {
    id: 'THYROID',
    name: 'Thyroid Function Panel (T3, T4, Ultrasensitive TSH)',
    category: 'Endocrinology',
    sampleType: 'Serum',
    fastingRequired: false,
    tatHours: 8,
    price: 500,
    parameters: [
      { name: 'Total Triiodothyronine (T3)', unit: 'ng/dL', min: 80, max: 200 },
      { name: 'Total Thyroxine (T4)', unit: 'ug/dL', min: 5.1, max: 14.1 },
      { name: 'TSH 3rd Generation', unit: 'uIU/mL', min: 0.4, max: 4.2, criticalHigh: 20.0, criticalLow: 0.05 },
    ],
  },
];

// Hardcoded demo people, reports, appointments, and notifications removed.
// All clinical records must come from the authenticated backend API.
export const INITIAL_PATIENTS = [];
export const INITIAL_REPORTS = [];
export const INITIAL_APPOINTMENTS = [];
export const INITIAL_NOTIFICATIONS = [];