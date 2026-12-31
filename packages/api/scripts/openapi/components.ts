/**
 * @file scripts/openapi/components.ts
 * @description Hand-written OpenAPI component schemas (response envelopes and the main
 * resources) plus the rules that map an endpoint to the resource it returns.
 * Request bodies / query strings are NOT written here: they are generated from the Zod
 * schemas the routes really validate with (see generate.ts).
 */

/* eslint-disable @typescript-eslint/no-explicit-any */

export const ROLES = ["SUPER_ADMIN", "PRINCIPAL", "ADMIN", "TEACHER", "STUDENT", "PARENT", "DRIVER", "ALUMNI", "CASHIER", "SUPER_CASHIER"] as const;

const id = { type: "string", description: "Database id (cuid/uuid)" };
const dt = { type: "string", format: "date-time" };
const dtN = { type: ["string", "null"], format: "date-time" };
const strN = { type: ["string", "null"] };
const money = { type: "string", description: "Decimal amount in PKR (serialised as string)", example: "2500.00" };
const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const arr = (name: string) => ({ type: "array", items: ref(name) });
const e = (...values: string[]) => ({ type: "string", enum: values });

export const schemas: Record<string, any> = {
  // ── Envelopes ──
  PaginationMeta: {
    type: "object",
    description: "Returned in `meta` by every list endpoint.",
    properties: {
      page: { type: "integer", minimum: 1, example: 1 },
      limit: { type: "integer", minimum: 1, maximum: 100, example: 20 },
      total: { type: "integer", minimum: 0, example: 135 },
      totalPages: { type: "integer", minimum: 1, example: 7 },
    },
    required: ["page", "limit", "total", "totalPages"],
  },
  ApiSuccess: {
    type: "object",
    description: "Every successful response uses this envelope. `data` holds the payload.",
    properties: {
      success: { type: "boolean", const: true },
      message: { type: "string", example: "Success" },
      data: {},
      meta: ref("PaginationMeta"),
    },
    required: ["success", "message"],
  },
  ApiError: {
    type: "object",
    description: "Every error uses this envelope. `error.code` is a stable machine-readable code.",
    properties: {
      success: { type: "boolean", const: false },
      message: { type: "string", example: "Validation failed" },
      error: {
        type: "object",
        properties: {
          code: {
            type: "string",
            example: "VALIDATION_ERROR",
            description:
              "e.g. VALIDATION_ERROR, INVALID_QUERY, INVALID_PARAMS, AUTH_NO_TOKEN, AUTH_INVALID_TOKEN, TOKEN_EXPIRED, AUTH_TOKEN_REVOKED, RBAC_FORBIDDEN, TENANT_SUSPENDED, SA_PERMISSION_DENIED, NOT_FOUND, DUPLICATE, RELATION_CONFLICT, RATE_LIMITED, PAYLOAD_TOO_LARGE, UPLOAD_ERROR, INTERNAL_ERROR",
          },
          details: {
            description: "Validation errors: an object of field path → list of messages.",
            type: "object",
            additionalProperties: { type: "array", items: { type: "string" } },
            example: { password: ["Password must be at least 8 characters"] },
          },
        },
        required: ["code"],
      },
    },
    required: ["success", "message", "error"],
  },
  ActionResult: {
    type: "object",
    description: "Result of an action endpoint (counts, flags or the changed record).",
    additionalProperties: true,
  },
  BroadcastResult: {
    type: "object",
    description: "Result of a notification / message broadcast.",
    properties: {
      recipientCount: { type: "integer" },
      pushCount: { type: "integer" },
      smsCount: { type: "integer" },
      emailCount: { type: "integer" },
      broadcastId: { type: "string" },
    },
    additionalProperties: true,
  },
  Dashboard: {
    type: "object",
    description: "Role dashboard: counters, today's items and recent activity. Shape differs per role.",
    additionalProperties: true,
  },
  Report: {
    type: "object",
    description: "Aggregated report / analytics payload (totals, breakdowns, series).",
    additionalProperties: true,
  },

  // ── Identity ──
  SchoolRef: {
    type: ["object", "null"],
    properties: { id, name: { type: "string" }, code: { type: "string", example: "LHR001" }, type: e("SCHOOL", "COLLEGE", "UNIVERSITY"), city: { type: "string" }, logo: strN },
  },
  User: {
    type: "object",
    properties: {
      id,
      uniqueId: { type: "string", example: "TCH-LHR001-0045", description: "Login ID: ROLE-SCHOOLCODE-NNNN (SA-0001 for super admins; the platform owner may have a chosen name, e.g. AQSandhu). Any letter case signs in." },
      role: e(...ROLES),
      tenantId: { type: "string" },
      firstName: { type: "string" },
      lastName: { type: "string" },
      fullName: { type: "string" },
      email: strN,
      phone: { type: "string", example: "+923001234567" },
      avatar: strN,
      gender: { type: ["string", "null"], enum: ["MALE", "FEMALE", "OTHER", null] },
      language: { type: "string", enum: ["en", "ur"] },
      darkMode: { type: "boolean" },
      soundEnabled: { type: "boolean" },
      twoFactorEnabled: { type: "boolean" },
      permissions: { type: "array", items: { type: "string" }, description: "Super admins only: the sections they may use (all of them for the owner)" },
      isOwner: { type: "boolean", description: "Super admins only" },
      isVerified: { type: "boolean" },
      isActive: { type: "boolean" },
      lastLoginAt: dtN,
      school: ref("SchoolRef"),
    },
    additionalProperties: true,
  },
  AuthTokens: {
    type: "object",
    properties: {
      accessToken: { type: "string", description: "JWT, send as `Authorization: Bearer <token>` (default lifetime 15 min)" },
      refreshToken: { type: "string", description: "Opaque rotating refresh token (default lifetime 7 days)" },
      expiresIn: { type: ["integer", "string"] },
    },
    required: ["accessToken", "refreshToken"],
  },
  LoginResult: {
    oneOf: [
      {
        type: "object",
        title: "Signed in",
        properties: { requires2FA: { const: false }, user: ref("User"), tokens: ref("AuthTokens") },
        required: ["user", "tokens"],
      },
      {
        type: "object",
        title: "Second factor needed",
        properties: {
          requires2FA: { const: true },
          twoFactorToken: { type: "string", description: "Send to POST /api/v1/auth/2fa/verify with the 6-digit code" },
          expiresInSeconds: { type: "integer", example: 300 },
        },
        required: ["requires2FA", "twoFactorToken"],
      },
    ],
  },
  OtpSent: {
    type: "object",
    properties: { maskedPhone: { type: "string", example: "+92300*****67" }, expiresInSeconds: { type: "integer" }, message: { type: "string" } },
    additionalProperties: true,
  },
  Session: {
    type: "object",
    properties: { id, ipAddress: strN, userAgent: strN, createdAt: dt, lastUsedAt: dtN, current: { type: "boolean" } },
  },
  TwoFactorSetup: {
    type: "object",
    properties: { qrCode: { type: "string", description: "data: URL of the QR image" }, secret: { type: "string" }, otpauthUrl: { type: "string" } },
    additionalProperties: true,
  },

  // ── Tenants / platform ──
  Tenant: {
    type: "object",
    description: "A school, college or university (one tenant).",
    properties: {
      id,
      name: { type: "string" },
      code: { type: "string", example: "LHR001" },
      type: e("SCHOOL", "COLLEGE", "UNIVERSITY"),
      city: { type: "string" },
      province: strN,
      address: { type: "string" },
      phone: { type: "string" },
      email: { type: "string" },
      logo: strN,
      status: e("ACTIVE", "SUSPENDED", "PENDING", "INACTIVE"),
      subscriptionPlan: e("FREE", "BASIC", "STANDARD", "PREMIUM"),
      subscriptionExpiry: dtN,
      maxTeachers: { type: "integer" },
      maxStudents: { type: "integer" },
      createdAt: dt,
    },
    additionalProperties: true,
  },
  PlatformPlan: {
    type: "object",
    properties: {
      id,
      name: { type: "string" },
      tier: e("FREE", "BASIC", "STANDARD", "PREMIUM"),
      priceMonthly: money,
      priceYearly: money,
      maxStudents: { type: "integer" },
      maxTeachers: { type: "integer" },
      maxStorageMb: { type: "integer" },
      smsQuotaMonthly: { type: "integer" },
      features: { type: "object", additionalProperties: true },
      isActive: { type: "boolean" },
    },
    additionalProperties: true,
  },
  SchoolSubscription: {
    type: "object",
    properties: { id, tenantId: { type: "string" }, planId: { type: "string" }, status: e("ACTIVE", "TRIAL", "EXPIRED", "CANCELLED"), startDate: dt, endDate: dt, amountPaid: money, autoRenew: { type: "boolean" } },
    additionalProperties: true,
  },
  OfflinePaymentRecord: {
    type: "object",
    description: "A payment for an Acadivo plan (institution tier or Student AI). Offline payments recorded by a super admin have gateway OFFLINE, a method and a reference.",
    properties: {
      id, kind: e("INSTITUTION", "STUDENT_AI"), tenantId: { type: "string" }, school: { type: ["object", "null"], additionalProperties: true }, studentId: strN, student: { type: ["object", "null"], additionalProperties: true },
      tier: strN, amount: { type: "number" }, currency: { type: "string", example: "PKR" }, status: e("PENDING", "COMPLETED", "FAILED"), gateway: strN,
      method: { type: ["string", "null"], enum: ["BANK_TRANSFER", "JAZZCASH", "EASYPAISA", "CASH", "CHEQUE", "OTHER", null] }, reference: strN, note: strN, paidAt: dtN,
      recordedBy: { type: ["object", "null"], additionalProperties: true }, createdAt: dt,
    },
    additionalProperties: true,
  },
  StudentAiPlan: {
    type: "object",
    properties: {
      id, studentId: { type: "string" }, student: { type: ["object", "null"], additionalProperties: true }, school: { type: ["object", "null"], additionalProperties: true },
      status: e("ACTIVE", "EXPIRED", "CANCELLED"), active: { type: "boolean" }, periodStart: dt, periodEnd: dt, quota: { type: "integer" }, used: { type: "integer" }, remaining: { type: "integer" }, purchasedBy: strN, updatedAt: dt,
    },
    additionalProperties: true,
  },
  StudentAiGrant: {
    type: "object",
    properties: { subscription: ref("StudentAiPlan"), payment: { oneOf: [ref("OfflinePaymentRecord"), { type: "null" }] }, extended: { type: "boolean" }, warnings: { type: "array", items: { type: "string" } } },
    additionalProperties: true,
  },
  SuperAdmin: {
    type: "object",
    properties: { user: ref("User"), isOwner: { type: "boolean" }, permissions: { type: "array", items: { type: "string" } } },
    additionalProperties: true,
  },
  AuditLog: {
    type: "object",
    properties: { id, tenantId: { type: "string" }, userId: strN, action: { type: "string" }, entityType: { type: "string" }, entityId: { type: "string" }, severity: e("LOW", "MEDIUM", "HIGH", "CRITICAL"), ipAddress: strN, createdAt: dt },
    additionalProperties: true,
  },
  Setting: { type: "object", properties: { key: { type: "string" }, value: { type: "string" }, category: { type: "string" } }, additionalProperties: true },

  // ── Academic structure ──
  Class: {
    type: "object",
    properties: { id, name: { type: "string", example: "Class 8" }, grade: { type: "string" }, roomNumber: strN, capacity: { type: "integer" }, academicYear: { type: "string", example: "2026-2027" }, isActive: { type: "boolean" }, sections: arr("Section") },
    additionalProperties: true,
  },
  Section: {
    type: "object",
    properties: { id, classId: { type: "string" }, name: { type: "string", example: "A" }, capacity: { type: "integer" }, roomNumber: strN, isActive: { type: "boolean" } },
    additionalProperties: true,
  },
  Subject: {
    type: "object",
    properties: { id, name: { type: "string" }, code: { type: "string" }, description: strN, creditHours: { type: "integer" }, isActive: { type: "boolean" } },
    additionalProperties: true,
  },
  Holiday: {
    type: "object",
    description: "A dated day off (Eid, 23 March, winter break). Calendar days in the school time zone, both ends included. Read by the school-day rule: on a holiday `schoolDay.isSchoolDay` is false and `schoolDay.holidayName` carries the name.",
    properties: {
      id,
      name: { type: "string", maxLength: 80 },
      startDate: { type: "string", format: "date" },
      endDate: { type: "string", format: "date" },
      days: { type: "integer", description: "Length in days (1 for a single day)." },
      createdBy: strN,
      createdAt: { type: "string", format: "date-time" },
      updatedAt: { type: "string", format: "date-time" },
    },
    additionalProperties: true,
  },
  TeacherAssignment: {
    type: "object",
    description: "Teacher ↔ subject ↔ class/section assignment.",
    properties: { id, teacherId: { type: "string" }, subjectId: { type: "string" }, classId: { type: "string" }, sectionId: { type: "string" }, academicYear: { type: "string" } },
    additionalProperties: true,
  },
  Person: {
    type: "object",
    description: "A teacher / student / parent / staff profile joined with its user account.",
    properties: {
      userId: { type: "string" },
      user: ref("User"),
      rollNumber: { type: "string", description: "Students only" },
      classId: { type: "string", description: "Students only" },
      sectionId: { type: "string", description: "Students only" },
      employeeId: { type: "string", description: "Teachers only" },
      children: { type: "array", items: { type: "object", additionalProperties: true }, description: "Parents only" },
    },
    additionalProperties: true,
  },
  CreatedAccount: {
    type: "object",
    description: "A newly created account. The generated login ID is in `user.uniqueId`; the first password is set by the user through first-login OTP.",
    properties: { user: ref("User"), parent: { type: ["object", "null"], additionalProperties: true, description: "Auto-created parent account (students only)" } },
    additionalProperties: true,
  },
  TimetableEntry: {
    type: "object",
    properties: {
      id,
      classId: { type: "string" },
      sectionId: { type: "string" },
      subjectId: { type: "string" },
      teacherId: { type: "string" },
      dayOfWeek: { type: "integer", minimum: 0, maximum: 6, description: "0 = Sunday" },
      periodNumber: { type: "integer" },
      startTime: { type: "string", example: "08:00" },
      endTime: { type: "string", example: "08:40" },
      roomNumber: strN,
      academicYear: { type: "string" },
    },
    additionalProperties: true,
  },

  // ── Daily work ──
  Attendance: {
    type: "object",
    properties: { id, studentId: { type: "string" }, classId: { type: "string" }, sectionId: { type: "string" }, date: dt, status: e("PRESENT", "ABSENT", "LATE", "LEAVE", "HALF_DAY", "EXCUSED"), remarks: strN, markedBy: { type: "string" } },
    additionalProperties: true,
  },
  AttendanceAlert: {
    type: "object",
    description: "Raised automatically when a student is absent 3 school days in a row; the parent is notified.",
    properties: { id, studentId: { type: "string" }, consecutiveDays: { type: "integer" }, startDate: dt, endDate: dtN, isResolved: { type: "boolean" } },
    additionalProperties: true,
  },
  Homework: {
    type: "object",
    properties: {
      id,
      teacherId: { type: "string" },
      classId: { type: "string" },
      sectionId: { type: "string" },
      subjectId: { type: "string" },
      title: { type: "string" },
      description: { type: "string" },
      attachments: { type: ["array", "null"], items: { type: "object", additionalProperties: true } },
      dueDate: dt,
      maxMarks: { type: ["integer", "null"] },
      status: e("PENDING", "ACTIVE", "CLOSED", "ARCHIVED"),
      submissionStatus: { type: "string", description: "For a student/parent: own submission status" },
    },
    additionalProperties: true,
  },
  HomeworkSubmission: {
    type: "object",
    properties: { id, homeworkId: { type: "string" }, studentId: { type: "string" }, submissionText: strN, attachments: { type: ["array", "null"], items: {} }, submittedAt: dtN, status: e("PENDING", "SUBMITTED", "LATE", "GRADED"), isLate: { type: "boolean" }, marks: { type: ["integer", "null"] }, feedback: strN },
    additionalProperties: true,
  },
  Exam: {
    type: "object",
    properties: { id, name: { type: "string" }, type: e("QUIZ", "MIDTERM", "FINAL", "ASSIGNMENT", "PROJECT", "PRACTICAL", "ORAL"), classId: { type: "string" }, subjectId: strN, startDate: dt, endDate: dtN, maxMarks: { type: "integer" }, passingMarks: { type: "integer" }, term: strN, status: e("SCHEDULED", "ONGOING", "COMPLETED", "CANCELLED"), academicYear: { type: "string" } },
    additionalProperties: true,
  },
  Mark: {
    type: "object",
    properties: { id, studentId: { type: "string" }, subjectId: { type: "string" }, examId: strN, examType: { type: "string" }, totalMarks: { type: "integer" }, obtainedMarks: { type: "integer" }, percentage: { type: "number" }, grade: { type: "string", description: "Calculated from the school's grading scheme" }, isAbsent: { type: "boolean" }, remarks: strN },
    additionalProperties: true,
  },
  GradingScheme: {
    type: "object",
    properties: {
      id,
      name: { type: "string" },
      isDefault: { type: "boolean" },
      passPercentage: { type: "number" },
      requirePassInEachSubject: { type: "boolean" },
      grades: { type: "array", items: { type: "object", properties: { grade: { type: "string" }, min: { type: "number" }, max: { type: "number" }, gpa: { type: "number" } }, additionalProperties: true } },
      academicYear: { type: "string" },
    },
    additionalProperties: true,
  },
  Result: {
    type: "object",
    properties: {
      id,
      studentId: { type: "string" },
      term: e("FIRST", "SECOND", "THIRD", "FINAL"),
      academicYear: { type: "string" },
      totalMarks: { type: "integer" },
      obtainedMarks: { type: "integer" },
      percentage: { type: "number" },
      grade: { type: "string" },
      gpa: { type: ["number", "null"] },
      rank: { type: ["integer", "null"] },
      status: e("PASS", "FAIL", "PROMOTED", "ABSENT", "INCOMPLETE"),
      isPublished: { type: "boolean" },
      teacherRemarks: strN,
      principalRemarks: strN,
      resultDetails: { type: "array", items: { type: "object", additionalProperties: true } },
    },
    additionalProperties: true,
  },
  ReportRequest: {
    type: "object",
    description: "A parent's progress-report request, or a teacher-initiated report.",
    properties: {
      id,
      parentId: { type: "string" },
      studentId: { type: "string" },
      teacherId: { type: "string" },
      reportType: e("PROGRESS", "ATTENDANCE", "BEHAVIOR", "COMPREHENSIVE"),
      status: e("PENDING", "COMPLETED", "REJECTED"),
      parentNote: strN,
      teacherRemarks: strN,
      behaviourRating: { type: ["integer", "null"], minimum: 1, maximum: 5 },
      pdfUrl: { type: ["string", "null"], description: "Download with GET /api/v1/report/requests/{id}/pdf" },
      requestedAt: dt,
      completedAt: dtN,
    },
    additionalProperties: true,
  },
  Question: {
    type: "object",
    properties: {
      id,
      studentId: { type: "string" },
      teacherId: { type: "string" },
      subjectId: strN,
      title: strN,
      content: { type: "string" },
      status: e("OPEN", "ANSWERED", "CLOSED"),
      answer: strN,
      answeredAt: dtN,
      isSharedWithClass: { type: "boolean", description: "Teacher allowed the class to see this Q&A" },
      createdAt: dt,
    },
    additionalProperties: true,
  },

  // ── Communication ──
  Conversation: {
    type: "object",
    properties: { id, type: e("DIRECT", "GROUP", "CLASS", "SCHOOL"), title: strN, lastMessageAt: dtN, lastMessagePreview: strN, unreadCount: { type: "integer" }, members: { type: "array", items: { type: "object", additionalProperties: true } } },
    additionalProperties: true,
  },
  Message: {
    type: "object",
    properties: {
      id,
      conversationId: strN,
      senderId: { type: "string" },
      receiverId: strN,
      content: { type: "string" },
      messageType: e("TEXT", "IMAGE", "FILE", "VOICE", "VIDEO", "ANNOUNCEMENT"),
      attachments: { type: ["array", "null"], items: {} },
      isRead: { type: "boolean", description: "Seen / unseen receipt" },
      readAt: dtN,
      createdAt: dt,
    },
    additionalProperties: true,
  },
  Contact: {
    type: "object",
    description: "Someone the caller is allowed to message.",
    properties: { id, uniqueId: { type: "string" }, role: e(...ROLES), fullName: { type: "string" }, avatar: strN, subtitle: { type: "string" } },
    additionalProperties: true,
  },
  Notification: {
    type: "object",
    properties: {
      id,
      title: { type: "string" },
      body: { type: "string" },
      type: e("ANNOUNCEMENT", "MESSAGE", "REPORT_READY", "FEE_DUE", "ATTENDANCE_ALERT", "HOMEWORK", "RESULT", "TIMETABLE_CHANGE", "ADVERTISEMENT"),
      priority: e("LOW", "NORMAL", "HIGH", "URGENT"),
      isRead: { type: "boolean" },
      readAt: dtN,
      data: { type: ["object", "null"], additionalProperties: true, description: "Deep-link payload, e.g. { route, id }" },
      createdAt: dt,
    },
    additionalProperties: true,
  },
  NotificationPreference: {
    type: "object",
    properties: {
      category: e("ATTENDANCE", "HOMEWORK", "FEE", "RESULT", "MESSAGE", "ANNOUNCEMENT", "SYSTEM", "EVENT"),
      pushEnabled: { type: "boolean" },
      emailEnabled: { type: "boolean" },
      smsEnabled: { type: "boolean" },
      inAppEnabled: { type: "boolean" },
      soundEnabled: { type: "boolean" },
      quietHoursStart: strN,
      quietHoursEnd: strN,
    },
    additionalProperties: true,
  },
  DeviceToken: {
    type: "object",
    properties: { id, token: { type: "string" }, platform: e("android", "ios", "web"), deviceName: strN, appVersion: strN, lastSeenAt: dt },
    additionalProperties: true,
  },
  Announcement: {
    type: "object",
    description: "Noticeboard item.",
    properties: {
      id,
      title: { type: "string" },
      content: { type: "string" },
      category: e("GENERAL", "EXAM", "HOLIDAY", "EVENT"),
      priority: e("LOW", "NORMAL", "HIGH", "URGENT"),
      targetAudience: e("ALL", "TEACHERS", "STUDENTS", "PARENTS", "ADMIN", "CLASS"),
      targetRoles: { type: "array", items: e(...ROLES) },
      targetClassId: strN,
      targetSectionId: strN,
      isPinned: { type: "boolean" },
      isArchived: { type: "boolean" },
      expiresAt: dtN,
      postedBy: { type: "string" },
      createdAt: dt,
    },
    additionalProperties: true,
  },

  // ── Fees ──
  FeeStructure: {
    type: "object",
    properties: { id, name: { type: "string" }, classId: strN, feeType: e("TUITION", "ADMISSION", "EXAM", "LAB", "SPORTS", "LIBRARY", "TRANSPORT", "MISC"), amount: money, frequency: e("MONTHLY", "QUARTERLY", "SEMESTERLY", "YEARLY", "ONE_TIME"), dueDay: { type: ["integer", "null"] }, lateFeePerDay: money, academicYear: { type: "string" }, isActive: { type: "boolean" } },
    additionalProperties: true,
  },
  FeeRecord: {
    type: "object",
    properties: {
      id,
      studentId: { type: "string" },
      feeStructureId: { type: "string" },
      period: { type: ["string", "null"], example: "2026-12" },
      amount: money,
      discountAmount: money,
      fineAmount: money,
      finalAmount: money,
      paidAmount: money,
      balance: money,
      status: e("PAID", "UNPAID", "PARTIAL", "WAIVED", "OVERDUE"),
      dueDate: dt,
      paidDate: dtN,
      receiptNumber: strN,
    },
    additionalProperties: true,
  },
  Installment: {
    type: "object",
    properties: { id, feeRecordId: { type: "string" }, installmentNumber: { type: ["integer", "null"] }, amount: money, paidAmount: money, dueDate: dt, status: e("PAID", "UNPAID", "PARTIAL", "WAIVED", "OVERDUE") },
    additionalProperties: true,
  },
  FeePayment: {
    type: "object",
    properties: {
      id,
      feeRecordId: { type: "string" },
      studentId: { type: "string" },
      amount: money,
      method: e("CASH", "BANK_TRANSFER", "EASYPAYSA", "JAZZCASH", "CHEQUE", "CARD", "ONLINE"),
      status: { type: "string", example: "COMPLETED" },
      gateway: strN,
      receiptNumber: strN,
      paidAt: dtN,
      redirectUrl: { type: "string", description: "Online payments only: where to send the payer" },
    },
    additionalProperties: true,
  },
  FeeDiscount: {
    type: "object",
    properties: { id, studentId: { type: "string" }, feeStructureId: strN, amount: money, percentage: { type: ["number", "null"] }, reason: strN, category: strN, effectiveDate: dt, expiryDate: dtN, isActive: { type: "boolean" } },
    additionalProperties: true,
  },
  FeeDefaulter: {
    type: "object",
    properties: { studentId: { type: "string" }, uniqueId: { type: "string" }, fullName: { type: "string" }, className: { type: "string" }, outstanding: money, overdueRecords: { type: "integer" } },
    additionalProperties: true,
  },

  // ── Ads ──
  Advertisement: {
    type: "object",
    description: "Shown only as a notification and on the Ads/Offers page — never on daily-work pages.",
    properties: {
      id,
      title: { type: "string" },
      description: { type: "string" },
      mediaType: { type: "string", enum: ["image", "video", "text"] },
      imageUrl: strN,
      videoUrl: strN,
      linkUrl: strN,
      ctaLabel: strN,
      advertiserName: strN,
      targetRoles: { type: "array", items: e(...ROLES) },
      targetProvinces: { type: "array", items: { type: "string" } },
      targetCities: { type: ["array", "null"], items: { type: "string" } },
      targetTenantIds: { type: "array", items: { type: "string" } },
      startDate: dt,
      endDate: dt,
      status: e("ACTIVE", "PENDING", "EXPIRED", "PAUSED", "ARCHIVED", "DRAFT"),
      impressionCount: { type: "integer" },
      clickCount: { type: "integer" },
      publishedAt: dtN,
    },
    additionalProperties: true,
  },

  // ── Files ──
  UploadedFile: {
    type: "object",
    properties: { url: { type: "string" }, originalName: { type: "string" }, mimetype: { type: "string" }, size: { type: "integer" }, provider: { type: "string", enum: ["local", "cloudinary", "s3"] } },
  },
  ImportResult: {
    type: "object",
    properties: {
      totalRows: { type: "integer" },
      imported: { type: "integer" },
      failed: { type: "integer" },
      errors: { type: "array", items: { type: "object", additionalProperties: true } },
      warnings: { type: "array", items: { type: "object", additionalProperties: true } },
      created: { type: "array", items: { type: "object", properties: { row: { type: "integer" }, uniqueId: { type: "string" }, name: { type: "string" }, parentId: { type: "string" } } } },
    },
    additionalProperties: true,
  },
  Health: {
    type: "object",
    properties: { status: { type: "string", example: "ok" }, service: { type: "string" }, timestamp: dt },
    additionalProperties: true,
  },
};

/** What an endpoint returns. `list` = array in `data` (+ pagination meta when it takes page/limit). */
export interface ResponseRule {
  test: RegExp;
  methods?: string[];
  schema: string;
  list?: boolean;
  /** Non-JSON response (PDF, CSV, XLSX, HTML, text). */
  media?: string;
}

// First match wins. Paths are relative to /api/v1 and use {param}.
export const responseRules: ResponseRule[] = [
  // binary / non JSON
  { test: /\.pdf$|\/pdf$/, schema: "", media: "application/pdf" },
  { test: /^\/export\//, schema: "", media: "text/csv" },
  { test: /^\/import\/templates?\b/, methods: ["get"], schema: "", media: "text/csv" },
  { test: /^\/metrics$/, schema: "", media: "text/plain" },

  // cash office (shapes: docs/CASH_OFFICE_CONTRACT.md)
  { test: /^\/cash\/(sessions|entries|reversals|cashiers|students|wallets|fines|plans\/schools|plans\/payments)$/, methods: ["get"], schema: "ActionResult", list: true },
  { test: /^\/cash\/(daybook|dashboard|plans\/summary|plans\/catalog)$/, schema: "Report" },
  { test: /^\/cash\//, schema: "ActionResult" },
  { test: /^\/import\//, methods: ["post"], schema: "ImportResult" },

  // auth
  { test: /^\/auth\/(login|2fa\/verify|verify-2fa|2fa\/login|first-login\/set-password|parent\/verify-otp-set-password|setup-parent-password)$/, schema: "LoginResult" },
  { test: /^\/auth\/refresh$/, schema: "AuthTokens" },
  { test: /^\/auth\/(first-login\/request-otp|parent\/initiate-password-setup|forgot-password)$/, schema: "OtpSent" },
  { test: /^\/auth\/me$/, schema: "User" },
  { test: /^\/auth\/sessions$/, methods: ["get"], schema: "Session", list: true },
  { test: /^\/auth\/(2fa\/setup|setup-2fa)$/, schema: "TwoFactorSetup" },
  { test: /^\/users\/me$/, schema: "User" },
  { test: /^\/users?\/(me\/)?preferences$/, schema: "ActionResult" },

  // health
  { test: /^\/health/, schema: "Health" },

  // dashboards & reports
  { test: /\/dashboard$/, schema: "Dashboard" },
  { test: /\/(analytics|reports\/[a-z-]+|attendance-summary|performance|teacher-activity|usage|summary|statistics|report|monthly-summary(\/stored)?|rankings|marks-sheet|class-sheet|conflicts|stats|enrollment)$/, methods: ["get"], schema: "Report" },

  // super admin
  { test: /^\/super-admin\/(me)$/, schema: "SuperAdmin" },
  { test: /^\/super-admin\/admins$/, methods: ["get"], schema: "SuperAdmin", list: true },
  { test: /^\/super-admin\/admins/, schema: "SuperAdmin" },
  { test: /^\/super-admin\/schools$/, methods: ["get"], schema: "Tenant", list: true },
  { test: /^\/super-admin\/schools\/\{id\}\/accounts$/, methods: ["get"], schema: "Person", list: true },
  { test: /^\/super-admin\/schools\/\{id\}\/accounts$/, schema: "CreatedAccount" },
  { test: /^\/super-admin\/schools\/\{id\}\/subscription$/, schema: "SchoolSubscription" },
  { test: /^\/super-admin\/payments$/, methods: ["get"], schema: "OfflinePaymentRecord", list: true },
  { test: /^\/super-admin\/student-ai$/, methods: ["get"], schema: "StudentAiPlan", list: true },
  { test: /^\/super-admin\/student-ai\/grants$/, schema: "StudentAiGrant" },
  { test: /^\/super-admin\/student-ai\/\{studentId\}\/revoke$/, schema: "StudentAiPlan" },
  { test: /^\/super-admin\/schools/, schema: "Tenant" },
  { test: /^\/super-admin\/plans$/, methods: ["get"], schema: "PlatformPlan", list: true },
  { test: /^\/super-admin\/plans/, schema: "PlatformPlan" },
  { test: /^\/super-admin\/subscriptions$/, methods: ["get"], schema: "SchoolSubscription", list: true },
  { test: /^\/super-admin\/subscriptions\/\{id\}$/, schema: "SchoolSubscription" },
  { test: /^\/super-admin\/users$/, methods: ["get"], schema: "User", list: true },
  { test: /^\/super-admin\/users\/\{id\}$/, schema: "User" },
  { test: /^\/super-admin\/announcements$/, methods: ["get"], schema: "BroadcastResult", list: true },
  { test: /^\/super-admin\/announcements/, schema: "BroadcastResult" },
  { test: /^\/super-admin\/audit-logs$/, schema: "AuditLog", list: true },
  { test: /^\/super-admin\/settings$/, methods: ["get"], schema: "Setting", list: true },

  // ads
  { test: /^\/(super-admin\/advertisements|advertisement\/admin)$/, methods: ["get"], schema: "Advertisement", list: true },
  { test: /^\/advertisement\/feed$/, methods: ["get"], schema: "Advertisement", list: true },
  { test: /\/audience-preview$/, schema: "ActionResult" },
  { test: /^\/(super-admin\/advertisements|advertisement\/(admin|feed))/, schema: "Advertisement" },

  // people & structure
  { test: /\/(teachers|students|parents|admins|staff)$/, methods: ["get"], schema: "Person", list: true },
  { test: /^\/school-admin\/(teachers|students|parents|staff)$/, methods: ["post"], schema: "CreatedAccount" },
  { test: /^\/parent\/children$/, schema: "Person", list: true },
  { test: /^\/school-admin\/parents\/lookup$/, schema: "Person", list: true },
  { test: /\/(teachers|students|parents|staff|children)\/\{[a-zA-Z]+\}$/, schema: "Person" },
  { test: /\/classes\/\{classId\}\/students$/, schema: "Person", list: true },
  { test: /\/classes$|\/my-classes$/, methods: ["get"], schema: "Class", list: true },
  { test: /\/classes(\/\{id\})?$/, schema: "Class" },
  { test: /\/sections$/, methods: ["get"], schema: "Section", list: true },
  { test: /\/sections/, schema: "Section" },
  { test: /\/subjects$/, methods: ["get"], schema: "Subject", list: true },
  { test: /\/subjects/, schema: "Subject" },
  { test: /\/(assignments|teacher-assignments)$/, methods: ["get"], schema: "TeacherAssignment", list: true },
  { test: /\/(assignments|assign-subject)/, schema: "TeacherAssignment" },
  { test: /\/profile$/, schema: "Person" },
  { test: /^\/school-admin\/holidays$/, methods: ["get"], schema: "Holiday", list: true },
  { test: /^\/school-admin\/holidays(\/\{id\})?$/, methods: ["post", "put", "patch"], schema: "Holiday" },
  { test: /^\/school-admin\/settings$/, schema: "ActionResult" },

  // timetable
  { test: /timetable/, methods: ["get"], schema: "TimetableEntry", list: true },
  { test: /^\/timetable(\/timetable)?\/bulk$/, schema: "TimetableEntry", list: true },
  { test: /^\/timetable/, methods: ["post", "put"], schema: "TimetableEntry" },

  // attendance
  { test: /^\/attendance\/alerts$/, methods: ["get"], schema: "AttendanceAlert", list: true },
  { test: /^\/attendance\/alerts/, schema: "AttendanceAlert" },
  { test: /attendance$/, methods: ["get"], schema: "Attendance", list: true },
  { test: /^\/attendance\/(me|student\/\{studentId\})$/, schema: "Attendance", list: true },
  { test: /^\/attendance\/(mark|bulk)$/, schema: "Attendance", list: true },
  { test: /^\/attendance/, methods: ["post", "put"], schema: "Attendance" },

  // homework
  { test: /\/submissions$/, schema: "HomeworkSubmission", list: true },
  { test: /\/(submit|grade)$/, schema: "HomeworkSubmission" },
  { test: /homework(\/pending-grading)?$/, methods: ["get"], schema: "Homework", list: true },
  { test: /^\/homework\/student\/\{studentId\}$/, schema: "Homework", list: true },
  { test: /^\/homework/, schema: "Homework" },

  // exams, marks, results
  { test: /^\/exams(\/my-exams)?$/, methods: ["get"], schema: "Exam", list: true },
  { test: /^\/exams/, schema: "Exam" },
  { test: /\/grading-schemes$/, methods: ["get"], schema: "GradingScheme", list: true },
  { test: /\/grading-schemes/, schema: "GradingScheme" },
  { test: /marks$/, methods: ["get"], schema: "Mark", list: true },
  { test: /^\/marks\/(me|student\/\{studentId\})$/, schema: "Mark", list: true },
  { test: /^\/marks(\/marks)?\/bulk$/, schema: "Mark", list: true },
  { test: /^\/marks/, schema: "Mark" },
  { test: /\/card$/, schema: "Result" },
  { test: /(results|\/result|\/result\/me|\/result\/student\/\{studentId\})$/, methods: ["get"], schema: "Result", list: true },
  { test: /^\/result\/(compile|publish|unpublish)$/, schema: "ActionResult" },
  { test: /result/, schema: "Result" },

  // reports (parent requests)
  { test: /(report-requests|\/report\/requests|\/reports)$/, methods: ["get"], schema: "ReportRequest", list: true },
  { test: /\/prefill$/, schema: "Report" },
  { test: /report-requests|\/report\/(requests|progress)/, schema: "ReportRequest" },

  // Q&A
  { test: /^\/qa\/teachers$/, schema: "Contact", list: true },
  { test: /^\/qa\/(questions|class-feed)$/, methods: ["get"], schema: "Question", list: true },
  { test: /^\/qa\//, schema: "Question" },

  // communication
  { test: /\/contacts$/, schema: "Contact", list: true },
  { test: /\/unread-count$/, schema: "ActionResult" },
  { test: /\/conversations$/, methods: ["get"], schema: "Conversation", list: true },
  { test: /\/conversations(\/\{id\})?$/, schema: "Conversation" },
  { test: /\/messages$/, methods: ["get"], schema: "Message", list: true },
  { test: /\/messages\/bulk$/, schema: "BroadcastResult" },
  { test: /\/messages/, schema: "Message" },
  { test: /\/(notify|notifications\/preview|fee-notices|remind|reminders\/send)$/, schema: "BroadcastResult" },
  { test: /\/(notices|announcements)$/, methods: ["get"], schema: "Announcement", list: true },
  { test: /\/(notices|announcements)/, schema: "Announcement" },
  { test: /^\/(principal|school-admin)\/notifications(\/sent)?$/, methods: ["get"], schema: "BroadcastResult", list: true },
  { test: /^\/(principal|school-admin)\/notifications$/, schema: "BroadcastResult" },

  // notifications
  { test: /^\/notifications$/, methods: ["get"], schema: "Notification", list: true },
  { test: /^\/notifications\/devices$/, schema: "DeviceToken", list: true },
  { test: /^\/notifications\/device-token$/, methods: ["post"], schema: "DeviceToken" },
  { test: /^\/notifications\/preferences$/, schema: "NotificationPreference", list: true },
  { test: /^\/notifications\/\{id\}\/read$/, schema: "Notification" },

  // fees
  { test: /\/fee-defaulters$|^\/fee\/defaulters$/, methods: ["get"], schema: "FeeDefaulter", list: true },
  { test: /^\/fee\/structures$/, methods: ["get"], schema: "FeeStructure", list: true },
  { test: /^\/fee\/structures/, schema: "FeeStructure" },
  { test: /^\/fee\/discounts$/, methods: ["get"], schema: "FeeDiscount", list: true },
  { test: /^\/fee\/discounts\/sibling$/, schema: "FeeDiscount", list: true },
  { test: /^\/fee\/discounts/, schema: "FeeDiscount" },
  { test: /\/installments$/, methods: ["get"], schema: "Installment", list: true },
  { test: /\/installments$/, schema: "Installment", list: true },
  { test: /^\/fee\/payments$/, methods: ["get"], schema: "FeePayment", list: true },
  { test: /\/receipt$/, schema: "FeePayment" },
  { test: /payments|pay-online|\/confirm$/, schema: "FeePayment" },
  { test: /^\/fee\/records\/generate$/, schema: "ActionResult" },
  { test: /(\/fees|^\/fee\/records|^\/fee\/my|^\/fee\/student\/\{studentId\})$/, methods: ["get"], schema: "FeeRecord", list: true },
  { test: /^\/fee\/records/, schema: "FeeRecord" },

  // uploads
  { test: /^\/upload\/multiple$/, schema: "UploadedFile", list: true },
  { test: /^\/upload/, schema: "UploadedFile" },
  { test: /^\/metrics\/json$/, schema: "Report" },

  // everything else is an action (flags, counts or the changed record)
  { test: /.*/, schema: "ActionResult" },
];

/** Endpoints kept only for older clients. */
export const deprecatedPaths = new Set<string>([
  "post /api/v1/auth/verify-2fa",
  "post /api/v1/auth/2fa/login",
  "post /api/v1/auth/setup-2fa",
  "post /api/v1/auth/parent/initiate-password-setup",
  "post /api/v1/auth/parent/verify-otp-set-password",
  "post /api/v1/auth/setup-parent-password",
  "get /api/v1/user/preferences",
  "put /api/v1/user/preferences",
  "get /api/v1/timetable/timetable",
  "post /api/v1/timetable/timetable",
  "post /api/v1/timetable/timetable/bulk",
  "get /api/v1/marks/marks",
  "post /api/v1/marks/marks/bulk",
  "get /api/v1/export/fee",
  "post /api/v1/upload",
]);

/**
 * Hand-written summaries, keyed "method /path-below-/api/v1". Everything else gets a summary
 * made from its path (generate.ts → summary()).
 */
export const summaries: Record<string, string> = {
  // drawer
  "get /cash/session/current": "My cash drawer now, its latest entries and my last closed drawer",
  "post /cash/session/open": "Open my cash drawer with an opening float",
  "post /cash/session/close": "Count the cash and close my drawer (a difference needs a note)",
  "get /cash/sessions": "Cash drawers: a cashier's own, the office's all",
  "get /cash/sessions/{id}": "One cash drawer with all its entries",
  "get /cash/sessions/{id}/report.pdf": "Closing slip of a cash drawer (PDF)",
  "post /cash/sessions/{id}/confirm": "Office confirms the cash it received for a closed drawer",
  "get /cash/entries": "Cash ledger: every rupee in and out, with totals",
  "post /cash/entries": "Write a petty expense, bank deposit, refund or other cash income (voucher number)",
  "get /cash/daybook": "Day book: everything received on one day, by method, kind and receiver",
  "get /cash/dashboard": "Cashier's home figures: today, this month, dues or expiring plans",
  // reversals
  "get /cash/reversals": "Requests to take back a receipt",
  "post /cash/reversals": "Ask to take back a wrong receipt (the office's own request is done at once)",
  "post /cash/reversals/{id}/approve": "Approve: the receipt is taken back and the amount is owed again",
  "post /cash/reversals/{id}/reject": "Refuse a request to take back a receipt",
  // accounts
  "get /cash/cashiers": "Cashier accounts (a school's cashiers, or the platform's super cashiers)",
  "post /cash/cashiers": "Create a cashier account (CSH-… for a school, SC-… for the platform)",
  "patch /cash/cashiers/{id}": "Change a cashier account, reset its password or switch it off",
  // school counter
  "get /cash/students": "Find a student at the counter with the balance owed and overdue",
  "get /cash/wallets": "Students' canteen wallets with balances",
  "post /cash/wallets/{studentId}/topup": "Top up a student's canteen wallet (cash goes into the drawer)",
  "get /cash/fines": "Unpaid library fines",
  "post /cash/fines/{loanId}/pay": "Take a library fine in cash",
  // plans sold by Acadivo
  "get /cash/plans/catalog": "Plans for sale with their prices, and the student AI plan",
  "get /cash/plans/schools": "Schools with their plan, end date and last payment",
  "post /cash/plans/school-payments": "Record a school's payment for a plan (price × periods)",
  "get /cash/plans/students/lookup": "Look one student up by ID for the student AI plan",
  "post /cash/plans/student-payments": "Record a student's payment for the AI plan (price × months)",
  "get /cash/plans/payments": "Plan payments ledger with the total of what counts",
  "get /cash/plans/payments/{id}/receipt": "Receipt of a plan payment",
  "get /cash/plans/payments/{id}/receipt.pdf": "Receipt of a plan payment (PDF)",
  "get /cash/plans/summary": "Plan sales summary: by kind, method, plan and month; plans ending soon",
};

export const tagInfo: Record<string, { name: string; description: string }> = {
  "": { name: "System", description: "Liveness and service info (outside /api/v1)." },
  health: { name: "Health", description: "Liveness/readiness probes for load balancers and Kubernetes." },
  auth: { name: "Auth", description: "Login with ID + password, first-login OTP, password reset, 2FA, sessions." },
  users: { name: "Me", description: "The signed-in user's profile and preferences." },
  user: { name: "Me", description: "The signed-in user's profile and preferences." },
  "super-admin": { name: "Super Admin", description: "Platform owner: schools, subscriptions, analytics, broadcasts, ads, sub-admins with granular permissions." },
  principal: { name: "Principal", description: "Principal dashboard, broadcasts, messages, noticeboard and school-wide reports." },
  "school-admin": { name: "School Administration", description: "Accounts (auto-generated IDs), classes, sections, subjects, assignments, noticeboard, notifications and reports." },
  teacher: { name: "Teacher", description: "Teacher dashboard, classes, students, timetable, notifications to class students/parents." },
  student: { name: "Student", description: "Student self-service: dashboard, timetable, attendance, homework, results, fees." },
  parent: { name: "Parent", description: "Parent view of own children only, and report requests." },
  fee: { name: "Fees", description: "Fee structures, records, installments, discounts, payments (cash + JazzCash/EasyPaisa), receipts, defaulters, reminders." },
  result: { name: "Results", description: "Grading schemes, result compilation/publishing, report cards (PDF)." },
  report: { name: "Progress Reports", description: "Parent report requests → teacher fills → PDF → parent downloads." },
  communication: { name: "Communication", description: "Direct/group messaging with read receipts, announcements and notifications." },
  advertisement: { name: "Advertisements", description: "Ad management (super admin) and the Ads/Offers feed for users." },
  upload: { name: "Uploads", description: "File uploads (multipart). Stored per tenant on local disk, Cloudinary or S3." },
  qa: { name: "Q&A", description: "Students ask teachers; teachers answer and may share an answer with the class." },
  exams: { name: "Exams", description: "Exam schedule and marks sheets." },
  homework: { name: "Homework", description: "Assignments, online submission, late flags, grading and feedback." },
  timetable: { name: "Timetable", description: "Class timetables with clash detection; changes notify affected users." },
  attendance: { name: "Attendance", description: "Daily attendance, monthly summaries, 3-day absence alerts." },
  marks: { name: "Marks", description: "Subject-wise marks with automatic grades from the school's grading scheme." },
  export: { name: "Export", description: "CSV exports for administration." },
  import: { name: "Import", description: "CSV/XLSX bulk import of students, teachers and parents." },
  notifications: { name: "Notifications", description: "Notification history, read state, device tokens (FCM) and preferences." },
  metrics: { name: "Metrics", description: "Prometheus metrics (open outside production; bearer METRICS_TOKEN in production)." },
  "live-classes": { name: "Online Classes", description: "Live classes on Jitsi Meet (or an external https link): scheduling, weekly series, join window, auto + manual attendance, recordings. Premium feature ONLINE_CLASSES (402 otherwise)." },
  ptm: { name: "Parent-Teacher Meetings", description: "PTM days, teacher availability slots, parent booking per child, cancel/reschedule cutoff, reminders, meeting notes, bookings report." },
  library: { name: "Library", description: "Free. Catalogue with numbered copies (accession no. / barcode), CSV/XLSX import, search, issue / return / renew with per-role loan limits and due dates, late fines (PKR; optionally added to the student's fee record), reservations queue, overdue reminders, reports. Teachers run the desk only with the LIBRARIAN duty." },
  canteen: { name: "Canteen", description: "Free. Menu items (English/Urdu, PKR, stock, dietary tags), daily menu, lunch pre-orders by parents/students before a cutoff, per-student wallet (cash top-ups by staff, online through the payment gateway; 501 without one), daily spend limit, placed → preparing → ready → collected / cancelled with refund, kitchen view and reports. Teachers run the counter only with the CANTEEN_MANAGER duty." },
  transport: { name: "Transport", description: "Free. School van GPS tracking: vehicles, drivers (role DRIVER, ID prefix DRV-, transport endpoints + own account only), routes with ordered stops, student ↔ stop assignment, optional link to a TRANSPORT fee structure. The driver app starts / ends a trip (morning PICKUP / afternoon DROP), posts GPS every 10–15 s and marks students boarded / dropped. Positions are stored per trip (track kept TRANSPORT_TRACK_RETENTION_DAYS, default 30) and pushed over Socket.io (`transport:subscribe` → `transport:location`, `transport:trip`, `transport:rider`) only to that vehicle's families and school staff, and only while a trip is ACTIVE. Parents get the ETA to their stop (distance / speed estimate) and notifications: trip started, van approaching, boarded, dropped, delays." },
  alumni: { name: "Alumni", description: "Free. The office moves a student who graduated / left to role ALUMNI (ID STD-… becomes ALM-… with the same number; the old ID still signs in). Opt-in directory (name, batch, and per-field switches for city, occupation, organisation, university, https LinkedIn link — never phone / e-mail), institution events and news with comments and RSVP, job / internship posts by alumni moderated by the school, mentorship (alumni opt in; a student's request is approved by the school, then accepted or declined by the mentor)." },
  billing: { name: "Billing & Plans", description: "Normal use is free. Institution tiers (FREE/BASIC/STANDARD/PREMIUM, PKR/month) unlock premium features; the separate Student AI plan. Checkout runs through the payment gateway interface (mock in development)." },
  cash: { name: "Cash Office", description: "The school's CASHIER (ID CSH-…): opens a cash drawer, takes fees (through /fee), canteen top-ups and library fines, writes petty expenses and bank deposits, counts and closes the drawer; the principal / administration confirm the cash and decide requests to take back a wrong receipt. A cashier cannot change what is owed. The platform's SUPER_CASHIER (ID SC-…) records only what schools and students pay Acadivo for plans, never a school's own fees; a super admin with SUBSCRIPTIONS_MANAGE confirms and decides there (accounts: SUPER_ADMINS_MANAGE). The tenant is always the caller's own. Errors: 409 CASH_DRAWER_CLOSED / CASH_DRAWER_ALREADY_OPEN / NOT_ENOUGH_CASH / NOT_CLOSED / ALREADY_CONFIRMED / REVERSAL_EXISTS / ALREADY_REVERSED / ALREADY_DECIDED / DRAWER_STILL_OPEN / PLAN_DOWNGRADE_NEEDS_ADMIN / DUPLICATE_PAYMENT_REFERENCE, 400 DIFFERENCE_NOTE_REQUIRED / REFERENCE_REQUIRED / AMOUNT_MISMATCH / ONLINE_PAYMENT." },
  ai: { name: "AI", description: "Teacher AI (draft or refine an answer to a student's question; needs AI_TEACHER) and Student AI (verify and explain the teacher's answer; the student's own plan). Errors: 402 FEATURE_NOT_IN_PLAN / STUDENT_AI_NOT_SUBSCRIBED, 422 AI_CONTENT_BLOCKED, 429 AI_QUOTA_EXCEEDED, 503 AI_PROVIDER_UNAVAILABLE." },
};
