export type EmailLocale = 'bs-BA' | 'en';
export type BookingEmailField = 'organization.name' | 'booking.reference' | 'booking.title'
  | 'booking.startsAt' | 'booking.endsAt' | 'booking.timezone' | 'booking.publicVenue';
export type EmailMark = { readonly type: 'bold' | 'italic' | 'underline' | 'strike' }
  | { readonly type: 'link'; readonly href: string };
export type EmailInline = { readonly type: 'text'; readonly text: string; readonly marks: readonly EmailMark[] }
  | { readonly type: 'field'; readonly id: string; readonly key: BookingEmailField; readonly marks: readonly EmailMark[] }
  | { readonly type: 'hardBreak' };
export type EmailHeaderInline = Exclude<EmailInline, { readonly type: 'hardBreak' }>;
export interface EmailParagraph {
  readonly type: 'paragraph'; readonly id: string;
  readonly align: 'start' | 'center' | 'end'; readonly content: readonly EmailInline[];
}
export interface EmailList<Type extends 'bulletList' | 'orderedList'> {
  readonly type: Type; readonly id: string;
  readonly content: readonly { readonly type: 'listItem'; readonly id: string; readonly content: readonly EmailBlock[] }[];
}
export type EmailBlock = EmailParagraph
  | { readonly type: 'heading'; readonly id: string; readonly level: 1 | 2 | 3;
      readonly align: 'start' | 'center' | 'end'; readonly content: readonly EmailInline[] }
  | { readonly type: 'blockquote'; readonly id: string; readonly content: readonly EmailBlock[] }
  | EmailList<'bulletList'> | EmailList<'orderedList'>
  | { readonly type: 'horizontalRule'; readonly id: string };
export interface EmailDocument {
  readonly schemaVersion: 1;
  readonly purpose: 'booking_notice';
  readonly mode: 'rich_email';
  readonly locale: EmailLocale;
  readonly catalogueVersion: 'booking_notice_v1';
  readonly subject: readonly EmailHeaderInline[];
  readonly preheader: readonly EmailHeaderInline[];
  readonly body: readonly EmailBlock[];
  readonly plainText: { readonly mode: 'generated' }
    | { readonly mode: 'authored'; readonly content: readonly EmailInline[] };
}
export interface EmailRender {
  readonly rendererVersion: 'rich_email_v1';
  readonly catalogueVersion: 'booking_notice_v1';
  readonly projectionType: 'synthetic_booking_notice_v1';
  readonly profile: 'normal' | 'long' | 'missing';
  readonly locale: EmailLocale;
  readonly subject: string;
  readonly preheader: string;
  readonly html: string;
  readonly text: string;
  readonly generatedText: string;
  readonly plainTextDiffers: boolean;
  readonly usedFields: readonly BookingEmailField[];
  readonly outputDigest: string;
}
