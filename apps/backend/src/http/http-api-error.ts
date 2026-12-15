export type HttpErrorCode =
  | 'INVALID_REQUEST'
  | 'SESSION_NOT_FOUND'
  | 'TOPIC_NOT_FOUND'
  | 'RESOURCE_NOT_FOUND'
  | 'INVALID_SESSION_STATE'
  | 'ANSWER_ALREADY_REGISTERED'
  | 'RETRY_LIMIT_REACHED'
  | 'INTERNAL_ERROR';

export interface HttpErrorBody {
  statusCode: number;
  code: HttpErrorCode;
  message: string;
}

export class HttpApiError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: HttpErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'HttpApiError';
  }

  toBody(): HttpErrorBody {
    return {
      statusCode: this.statusCode,
      code: this.code,
      message: this.message,
    };
  }
}
