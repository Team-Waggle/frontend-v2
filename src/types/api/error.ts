export interface ApiErrorResponse {
  status: number;
  code: string;
  message: string;
  detail?: unknown;
}
