/** Renderer 1 is shared by review and dispatch. Preserve its historical meaning;
 * a future template change needs a successor renderer version. */
export interface BookingDisruptionEmailFacts {
  readonly rendererVersion: number;
  readonly locale: "en" | "bs-BA";
  readonly senderLabel: string;
  readonly bookingCode: string;
  readonly noticeCode: string;
  readonly publicSummary: string;
  readonly issuedAt: string | Date;
  readonly affectedFrom: string | Date | null;
  readonly affectedUntil: string | Date | null;
}
export interface RenderedBookingDisruptionEmail { readonly subject: string; readonly text: string }

function boundedLabel(value: string, limit: number): string {
  if (typeof value !== "string" || !value.trim() || [...value].length > limit || /[\p{Cc}\p{Cs}]/u.test(value)) {
    throw new TypeError("Unsupported booking notice label.");
  }
  return value;
}
function instant(value: string | Date): Date {
  if (typeof value !== "string" && !(value instanceof Date)) throw new TypeError("Unsupported booking notice timestamp.");
  if (typeof value === "string" && !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/.test(value)) {
    throw new TypeError("Unsupported booking notice timestamp.");
  }
  const date = value instanceof Date ? new Date(value.getTime()) : new Date(value);
  if (!Number.isFinite(date.getTime()) || date.getUTCFullYear() < 1 || date.getUTCFullYear() > 9999) {
    throw new TypeError("Unsupported booking notice timestamp.");
  }
  return date;
}
function format(value: Date, bosnian: boolean): string {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-GB", {
    timeZone: "UTC", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(value).map(part => [part.type, part.value]));
  const year = parts.year!.padStart(4,"0");
  return bosnian ? `${parts.day}.${parts.month}.${year} ${parts.hour}:${parts.minute} UTC`
    : `${year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute} UTC`;
}
export function renderBookingDisruptionEmail(facts: BookingDisruptionEmailFacts): RenderedBookingDisruptionEmail {
  if (facts.rendererVersion !== 1 || !["en","bs-BA"].includes(facts.locale)) throw new TypeError("Unsupported booking notice renderer.");
  const booking = boundedLabel(facts.bookingCode,80), notice = boundedLabel(facts.noticeCode,80), sender = boundedLabel(facts.senderLabel,320);
  if (typeof facts.publicSummary !== "string" || !facts.publicSummary.trim() || [...facts.publicSummary].length > 2000
      || /[\p{Cs}\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/u.test(facts.publicSummary)) {
    throw new TypeError("Unsupported booking notice public summary.");
  }
  const issued = instant(facts.issuedAt), from = facts.affectedFrom === null ? null : instant(facts.affectedFrom), until = facts.affectedUntil === null ? null : instant(facts.affectedUntil);
  if (from && until && until <= from) throw new TypeError("Unsupported booking notice interval.");
  const bs = facts.locale === "bs-BA";
  const lines = [
    `${bs ? "Pošiljalac obavijesti" : "Notice from"}: ${sender}`,
    `${bs ? "Rezervacija" : "Booking"}: ${booking}`,
    `${bs ? "Referenca obavijesti" : "Notice reference"}: ${notice}`,
    `${bs ? "Vrijeme izdavanja" : "Issued at"}: ${format(issued,bs)}`, "", facts.publicSummary,
  ];
  if (from) lines.push("", `${bs ? "Početak pogođenog perioda" : "Affected from"}: ${format(from,bs)}`);
  if (until) lines.push(`${bs ? "Kraj pogođenog perioda" : "Affected until"}: ${format(until,bs)}`);
  lines.push("", bs ? "Za pitanja i dogovor o daljnjim koracima kontaktirajte pošiljaoca." : "Contact the sender with questions or to agree any next steps.");
  return Object.freeze({subject:`${bs ? "Obavijest o rezervaciji" : "Notice about booking"} ${booking}`,text:lines.join("\n")});
}

// A missing SMTP phase after submission starts cannot prove non-acceptance.
// Preserve uncertainty instead of automatically resending a possible message.
export function bookingDisruptionFailureIsUncertain(error: unknown, submissionStarted: boolean): boolean {
  if (!submissionStarted) return false;
  const candidate = typeof error === "object" && error !== null ? error as {command?:unknown;responseCode?:unknown} : {};
  const phase = typeof candidate.command === "string" ? candidate.command.trim().toUpperCase() : "";
  if (/^(?:CONN|EHLO|HELO|STARTTLS|AUTH(?: .*)?|MAIL FROM|RCPT TO)$/.test(phase)) return false;
  if (phase === "DATA" && typeof candidate.responseCode === "number" && candidate.responseCode >= 400 && candidate.responseCode <= 599) return false;
  return true;
}

export function validateBookingDisruptionRecipient(value:string):string {
  if(typeof value!=="string"||value.length>320||/[\p{Cc}\p{Cs}\s<>(),;:\[\]"\\]/u.test(value))throw new TypeError("Invalid contact value for a booking notice recipient.");
  const parts=value.split("@");
  if(parts.length!==2||!parts[0]||!parts[1])throw new TypeError("Invalid contact value for a booking notice recipient.");
  return value;
}
