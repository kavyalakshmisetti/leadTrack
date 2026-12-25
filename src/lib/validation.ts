import type { StageCategory } from '../types/database';

export interface LeadFormValues {
  customer_name: string;
  mobile_number: string;
  area: string;
  occupation: string;
  source_id: string;
  product_id: string;
  expected_annual_premium: string;
  actual_annual_premium: string;
  current_stage_id: string;
  initial_notes: string;
  next_followup_date: string;
}

export interface ValidationErrors {
  [field: string]: string;
}

export function normalizeMobile(raw: string): string {
  return raw.replace(/\D/g, '').slice(0, 10);
}

export function isValidIndianMobile(raw: string): boolean {
  return /^[6-9][0-9]{9}$/.test(raw.trim());
}

export function validateLeadForm(
  values: LeadFormValues,
  stageCategory: StageCategory
): ValidationErrors {
  const errors: ValidationErrors = {};

  if (values.customer_name.trim().length < 2) {
    errors.customer_name = 'Enter customer full name (at least 2 characters).';
  }

  const mobile = values.mobile_number.trim();
  if (!mobile) {
    errors.mobile_number = 'Mobile number is required.';
  } else if (!isValidIndianMobile(mobile)) {
    errors.mobile_number = 'Enter a valid 10-digit Indian mobile number starting with 6–9.';
  }

  if (values.area.trim().length < 2) {
    errors.area = 'Enter customer area or locality.';
  }

  if (values.occupation.trim().length < 2) {
    errors.occupation = 'Enter customer occupation.';
  }

  if (!values.source_id) {
    errors.source_id = 'Select a lead source.';
  }

  if (!values.product_id) {
    errors.product_id = 'Select a product interest.';
  }

  if (!values.current_stage_id) {
    errors.current_stage_id = 'Select a lead stage.';
  }

  const expected = Number(values.expected_annual_premium);
  if (!values.expected_annual_premium.trim() || !Number.isFinite(expected) || expected < 0) {
    errors.expected_annual_premium = 'Enter a valid expected annual premium (0 or higher).';
  }

  if (stageCategory === 'won') {
    const actual = Number(values.actual_annual_premium);
    if (!values.actual_annual_premium.trim() || !Number.isFinite(actual) || actual <= 0) {
      errors.actual_annual_premium = 'Actual annual premium must be greater than ₹0 when issuing a policy.';
    }
  }

  return errors;
}

export function validateUserForm(input: {
  full_name: string;
  email: string;
  phone: string;
  password?: string;
  requirePassword: boolean;
}): ValidationErrors {
  const errors: ValidationErrors = {};
  if (input.full_name.trim().length < 2) {
    errors.full_name = 'Enter full name (at least 2 characters).';
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.email.trim())) {
    errors.email = 'Enter a valid email address.';
  }
  if (input.phone.trim() && !isValidIndianMobile(input.phone)) {
    errors.phone = 'Phone must be a valid 10-digit Indian mobile number.';
  }
  if (input.requirePassword && (!input.password || input.password.length < 8)) {
    errors.password = 'Temporary password must be at least 8 characters.';
  }
  return errors;
}
