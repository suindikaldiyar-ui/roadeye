export type DefectType = "pothole" | "crack" | "manhole";
export type Severity = "low" | "medium" | "high";
/** rejected — человек проверил и дефекта не нашёл */
export type DefectStatus = "new" | "in_progress" | "fixed" | "rejected";

/** Состояние покрытия на кадре в целом */
export type RoadCondition = "good" | "worn" | "bad" | "unknown";

/** Рамка на фото: доли ширины и высоты, 0..1 */
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Defect {
  id: string;
  type: DefectType;
  severity: Severity;
  latitude: number;
  longitude: number;
  address: string | null;
  photo_url: string | null;
  status: DefectStatus;
  ai_confidence: number | null;
  source: string | null;
  /** Нет у записей, сделанных до появления рамок */
  box?: Box | null;
  description?: string | null;
  detected_at: string;
  created_at: string;
}
