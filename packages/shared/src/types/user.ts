/**
 * User domain types
 */

export enum UserRole {
  SUPER_ADMIN = "SUPER_ADMIN",
  ADMIN = "ADMIN",
  PRINCIPAL = "PRINCIPAL",
  TEACHER = "TEACHER",
  STUDENT = "STUDENT",
  PARENT = "PARENT",
  DRIVER = "DRIVER",
  ALUMNI = "ALUMNI",
  CASHIER = "CASHIER",
  SUPER_CASHIER = "SUPER_CASHIER",
}

export interface User {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  fullName?: string;
  /** @deprecated Use firstName + lastName instead */
  name?: string;
  role: UserRole;
  tenantId?: string;
  isActive: boolean;
  phone?: string;
  avatar?: string;
  language?: string;
  darkMode?: boolean;
  soundEnabled?: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface UserProfile extends User {
  school?: string;
  address?: string;
  dateOfBirth?: Date;
  gender?: "MALE" | "FEMALE" | "OTHER";
}

// Backward compatibility alias
export type UserName = { name: string } & User;
