// All data in this file is SYNTHETIC. No real students, volunteers or contacts.

export const CAMPUS = "Demo Institute of Technology (synthetic)";
export const EXAM_DATE = "Mon 14 Dec";

export const TIMETABLE = [
  { id: "MA201-AM", course: "MA201", title: "Engineering Mathematics II", start: "10:00", end: "13:00", block: "Block B" },
  { id: "CS203-PM", course: "CS203", title: "Data Structures", start: "14:00", end: "17:00", block: "Block A" },
  { id: "PH102-AM", course: "PH102", title: "Physics I (backlog)", start: "10:00", end: "12:00", block: "Block C" },
];

// Accessibility scribe requests (students are anonymised IDs).
export const REQUESTS = [
  { id: "R1", student: "STU-1042", session: "MA201-AM", language: "English", room: "B-104", note: "Low vision" },
  { id: "R2", student: "STU-1187", session: "MA201-AM", language: "Odia", room: "B-106", note: "Fractured wrist" },
  { id: "R3", student: "STU-1220", session: "MA201-AM", language: "Hindi", room: "B-108", note: "Dysgraphia" },
  { id: "R4", student: "STU-1301", session: "CS203-PM", language: "English", room: "A-012", note: "Motor impairment" },
];

// Pre-verified volunteer roster. `exams` = exams the volunteer is themself sitting.
export const ROSTER = [
  { id: "V0", name: "Kabir Das", languages: ["English"], available: ["08:30", "13:30"], verified: true, standby: false, exams: [] },
  { id: "V1", name: "Priya Mohanty", languages: ["English", "Odia"], available: ["09:00", "14:00"], verified: true, standby: false, exams: [] },
  { id: "V2", name: "Arjun Nair", languages: ["English"], available: ["09:00", "13:30"], verified: true, standby: false, exams: [] },
  { id: "V3", name: "Sneha Patnaik", languages: ["English"], available: ["09:30", "13:30"], verified: true, standby: true, exams: [] },
  { id: "V4", name: "Rohit Sahu", languages: ["English", "Odia"], available: ["08:00", "17:00"], verified: true, standby: false, exams: ["MA201"] },
  { id: "V5", name: "Ananya Rao", languages: ["English", "Hindi"], available: ["09:00", "13:30"], verified: true, standby: false, exams: [] },
  { id: "V6", name: "Deepak Behera", languages: ["Odia"], available: ["11:00", "17:00"], verified: true, standby: false, exams: [] },
  { id: "V7", name: "Meera Iyer", languages: ["English"], available: ["09:00", "17:00"], verified: false, standby: false, exams: [] },
  { id: "V8", name: "Farhan Ali", languages: ["Hindi", "English"], available: ["13:30", "17:30"], verified: true, standby: false, exams: [] },
  { id: "V9", name: "Lipsa Swain", languages: ["Odia", "English"], available: ["13:30", "17:30"], verified: true, standby: true, exams: [] },
  { id: "V10", name: "Tanvi Kulkarni", languages: ["English", "Marathi"], available: ["13:00", "18:00"], verified: true, standby: false, exams: [] },
  { id: "V11", name: "Sourav Mishra", languages: ["English", "Odia"], available: ["09:00", "13:30"], verified: true, standby: false, exams: ["PH102"] },
];

// Bookings that existed before the morning of the exam.
export const INITIAL_BOOKINGS = [
  { request: "R1", volunteer: "V0", status: "confirmed" },
  { request: "R3", volunteer: "V5", status: "confirmed" },
  { request: "R4", volunteer: "V10", status: "confirmed" },
  // R2 was approved late last night and has no scribe yet.
];

export const DEFAULT_CANCELLATION =
  "Hi ma'am, Kabir here. Really sorry, I woke up with a high fever and can't make it for the 10am MA201 exam today. So sorry for the late notice.";

export const STALE_AFTER_HOURS = 24;
