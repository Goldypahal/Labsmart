-- Create sequence for collision-free sequential lab order numbers
CREATE SEQUENCE IF NOT EXISTS lab_order_number_seq START 1 INCREMENT 1 NO CYCLE;

-- Allow explicit UNVERIFIED flag when no age/sex reference interval is configured
ALTER TYPE "ParameterFlag" ADD VALUE IF NOT EXISTS 'UNVERIFIED';
