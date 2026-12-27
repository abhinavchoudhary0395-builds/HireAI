import type { ErrorRequestHandler, RequestHandler } from 'express';

export const notFound: RequestHandler = (req, _res, next) => {
  next(Object.assign(new Error(`Route ${req.method} ${req.originalUrl} was not found`), { status: 404 }));
};

/** Centralized, safe API errors. Never return stack traces or database internals to clients. */
export const errorHandler: ErrorRequestHandler = (error: any, _req, res, _next) => {
  if (res.headersSent) return;

  // Multer upload validation errors.
  if (error?.code === 'LIMIT_FILE_SIZE') {
    res.status(413).json({ success: false, error: 'The uploaded file is too large.' });
    return;
  }
  if (error?.name === 'MulterError') {
    res.status(400).json({ success: false, error: 'The uploaded file could not be processed.' });
    return;
  }

  // Prisma known request errors.
  if (error?.code === 'P2002') {
    res.status(409).json({ success: false, error: 'A record with these details already exists.' });
    return;
  }
  if (error?.code === 'P2025') {
    res.status(404).json({ success: false, error: 'The requested record was not found.' });
    return;
  }

  // Invalid JSON sent to express.json().
  if (error instanceof SyntaxError && error?.status === 400 && 'body' in error) {
    res.status(400).json({ success: false, error: 'Request body must contain valid JSON.' });
    return;
  }

  const status = Number(error?.status) || 500;
  const safeStatus = status >= 400 && status < 500 ? status : 500;
  if (safeStatus === 500) console.error('[HireAI API] Unexpected request error:', error);
  res.status(safeStatus).json({
    success: false,
    error: safeStatus === 500 ? 'An unexpected server error occurred. Please try again.' : (error?.message || 'Request failed.'),
  });
};
