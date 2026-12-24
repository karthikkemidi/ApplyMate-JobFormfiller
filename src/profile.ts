export interface Education {
  id: string;
  institution: string;
  credential: string;
  fieldOfStudy: string;
  startDate: string;
  endDate: string;
  details: string;
}

export interface Experience {
  id: string;
  employer: string;
  title: string;
  location: string;
  startDate: string;
  endDate: string;
  details: string;
}

export interface ProfileLink {
  id: string;
  label: string;
  url: string;
}

export interface Profile {
  id: string;
  fullName: string;
  email: string;
  phone: string;
  location: {
    city: string;
    region: string;
    country: string;
  };
  education: Education[];
  experience: Experience[];
  skills: string[];
  links: ProfileLink[];
  updatedAt: string;
}

export type ProfileErrors = Partial<Record<
  'fullName' | 'email' | 'phone' | 'links' | 'education' | 'experience' | 'skills',
  string
>>;

export function createEmptyProfile(): Profile {
  return {
    id: crypto.randomUUID(),
    fullName: '',
    email: '',
    phone: '',
    location: { city: '', region: '', country: '' },
    education: [],
    experience: [],
    skills: [],
    links: [],
    updatedAt: new Date().toISOString(),
  };
}

export function validateProfile(profile: Profile): ProfileErrors {
  const errors: ProfileErrors = {};
  const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  const phonePattern = /^[+()\d.\-\s]{7,25}$/;

  if (!profile.fullName.trim()) {
    errors.fullName = 'Enter your name.';
  } else if (profile.fullName.length > 120) {
    errors.fullName = 'Name must be 120 characters or fewer.';
  }

  if (!profile.email.trim()) {
    errors.email = 'Enter your email address.';
  } else if (!emailPattern.test(profile.email.trim())) {
    errors.email = 'Enter a valid email address.';
  }

  if (profile.phone.trim() && !phonePattern.test(profile.phone.trim())) {
    errors.phone = 'Enter a valid phone number or leave this blank.';
  }

  if (profile.education.length > 50) {
    errors.education = 'You can save up to 50 education entries.';
  }
  if (profile.experience.length > 50) {
    errors.experience = 'You can save up to 50 experience entries.';
  }
  if (profile.skills.length > 100 || profile.skills.some((skill) => skill.length > 80)) {
    errors.skills = 'Add up to 100 skills, with 80 characters or fewer per skill.';
  }
  if (profile.links.length > 50) {
    errors.links = 'You can save up to 50 professional links.';
  }

  if (profile.links.some((link) => {
    if (!link.url.trim()) return false;
    try {
      const url = new URL(link.url);
      return url.protocol !== 'https:' && url.protocol !== 'http:';
    } catch {
      return true;
    }
  })) {
    errors.links = 'Use a valid http or https URL for each link.';
  }

  return errors;
}

export function parseProfile(value: unknown): Profile {
  if (!isRecord(value)) throw new Error('Profile data must be an object.');

  const location = value.location;
  if (!isRecord(location)) throw new Error('Profile location is invalid.');
  if (!Array.isArray(value.education) || !Array.isArray(value.experience)
    || !Array.isArray(value.skills) || !Array.isArray(value.links)) {
    throw new Error('Profile lists are invalid.');
  }

  const profile: Profile = {
    id: readString(value.id, 'Profile ID', 100, true),
    fullName: readString(value.fullName, 'Name', 120),
    email: readString(value.email, 'Email', 254),
    phone: readString(value.phone, 'Phone', 40),
    location: {
      city: readString(location.city, 'City', 100),
      region: readString(location.region, 'Region', 100),
      country: readString(location.country, 'Country', 100),
    },
    education: parseEntries(value.education, 'education', {
      institution: 160,
      credential: 120,
      fieldOfStudy: 120,
      startDate: 20,
      endDate: 20,
      details: 2000,
    }).map((entry) => ({
      id: entryString(entry, 'id'),
      institution: entryString(entry, 'institution'),
      credential: entryString(entry, 'credential'),
      fieldOfStudy: entryString(entry, 'fieldOfStudy'),
      startDate: entryString(entry, 'startDate'),
      endDate: entryString(entry, 'endDate'),
      details: entryString(entry, 'details'),
    })),
    experience: parseEntries(value.experience, 'experience', {
      employer: 160,
      title: 160,
      location: 160,
      startDate: 20,
      endDate: 20,
      details: 2000,
    }).map((entry) => ({
      id: entryString(entry, 'id'),
      employer: entryString(entry, 'employer'),
      title: entryString(entry, 'title'),
      location: entryString(entry, 'location'),
      startDate: entryString(entry, 'startDate'),
      endDate: entryString(entry, 'endDate'),
      details: entryString(entry, 'details'),
    })),
    skills: parseStringList(value.skills, 'skills', 100, 80),
    links: parseEntries(value.links, 'links', { label: 80, url: 2048 }).map((entry) => ({
      id: entryString(entry, 'id'),
      label: entryString(entry, 'label'),
      url: entryString(entry, 'url'),
    })),
    updatedAt: readString(value.updatedAt, 'Updated date', 40, true),
  };

  if (!Number.isFinite(Date.parse(profile.updatedAt))) {
    throw new Error('Profile updated date is invalid.');
  }

  return profile;
}

function parseEntries(
  values: unknown[],
  label: string,
  fields: Record<string, number>,
): Array<Record<string, string>> {
  if (values.length > 50) throw new Error(`Profile has too many ${label} entries.`);
  return values.map((entry, index) => {
    if (!isRecord(entry)) throw new Error(`Profile ${label} entry ${index + 1} is invalid.`);
    const parsed: Record<string, string> = {
      id: readString(entry.id, `${label} ID`, 100, true),
    };
    for (const [field, maxLength] of Object.entries(fields)) {
      parsed[field] = readString(entry[field], `${label} ${field}`, maxLength);
    }
    return parsed;
  });
}

function parseStringList(values: unknown[], label: string, maxItems: number, maxLength: number): string[] {
  if (values.length > maxItems) throw new Error(`Profile has too many ${label}.`);
  return values.map((value, index) => readString(value, `${label} item ${index + 1}`, maxLength));
}

function entryString(entry: Record<string, string>, field: string): string {
  const value = entry[field];
  if (value === undefined) throw new Error(`Profile entry field ${field} is missing.`);
  return value;
}

function readString(value: unknown, label: string, maxLength: number, required = false): string {
  if (typeof value !== 'string' || value.length > maxLength || (required && !value.trim())) {
    throw new Error(`Profile ${label.toLowerCase()} is invalid.`);
  }
  return value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
