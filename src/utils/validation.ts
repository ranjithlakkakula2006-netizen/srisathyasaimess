export function normalizePhone10(raw?: string | null): string {
  const digits = String(raw || '').replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) {
    return digits.slice(2);
  }
  return digits.slice(-10);
}

export function validateFirstName(name: string): { valid: boolean; value: string; error?: string } {
  const clean = String(name || '').trim();
  if (!clean || clean.length < 2) {
    return { valid: false, value: clean, error: 'First Name is required (minimum 2 characters).' };
  }
  return { valid: true, value: clean };
}

export function validatePhone10Digits(phone: string): { valid: boolean; value: string; error?: string } {
  const rawDigits = String(phone || '').replace(/\D/g, '');
  const clean = rawDigits.length === 12 && rawDigits.startsWith('91') ? rawDigits.slice(2) : rawDigits;
  if (!/^\d{10}$/.test(clean)) {
    return { valid: false, value: clean, error: 'Please enter a valid 10-digit phone number.' };
  }
  return { valid: true, value: clean };
}

export function validateEmailAddress(email: string): { valid: boolean; value: string; error?: string } {
  const clean = String(email || '').trim().toLowerCase();
  if (!clean || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) {
    return { valid: false, value: clean, error: 'Please enter a valid Email ID (e.g. name@gmail.com).' };
  }
  return { valid: true, value: clean };
}

export function validateDateOfBirth(dob: string): { valid: boolean; value: string; error?: string } {
  const clean = String(dob || '').trim().slice(0, 10);
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(clean);
  if (!match) {
    return { valid: false, value: clean, error: 'Date of Birth is required (YYYY-MM-DD).' };
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const parsed = new Date(year, month - 1, day);

  if (
    isNaN(parsed.getTime()) ||
    parsed.getFullYear() !== year ||
    parsed.getMonth() !== month - 1 ||
    parsed.getDate() !== day
  ) {
    return { valid: false, value: clean, error: 'Please enter a valid calendar Date of Birth.' };
  }

  const today = new Date();
  const todayStart = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  if (parsed >= todayStart) {
    return { valid: false, value: clean, error: 'Date of Birth must be a valid date in the past.' };
  }

  let age = todayStart.getFullYear() - parsed.getFullYear();
  const monthDiff = todayStart.getMonth() - parsed.getMonth();
  if (monthDiff < 0 || (monthDiff === 0 && todayStart.getDate() < parsed.getDate())) {
    age -= 1;
  }

  if (age < 10) {
    return { valid: false, value: clean, error: 'You must be at least 10 years old to create an account.' };
  }

  if (age > 120) {
    return { valid: false, value: clean, error: 'Please enter a valid Date of Birth.' };
  }

  return { valid: true, value: clean };
}

export function getMaxDobForMinAge(minYears: number = 10): string {
  const d = new Date();
  d.setFullYear(d.getFullYear() - minYears);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}
