// The error of a job that was stopped, like the one of an aborted fetch.
export const abortError = () => new DOMException("Aborted", "AbortError");
