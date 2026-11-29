let guard = null;

export function setLeaveGuard(fn) { guard = fn; }
export function getLeaveGuard() { return guard; }
export function navigate(path) { location.hash = '#' + path; }
