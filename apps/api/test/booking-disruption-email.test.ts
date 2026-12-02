import assert from "node:assert/strict";
import test from "node:test";
import {renderBookingDisruptionEmail,type BookingDisruptionEmailFacts} from "../src/booking-disruption-email.js";
const facts:BookingDisruptionEmailFacts={rendererVersion:1,locale:"bs-BA",senderLabel:"Synthetic venue",bookingCode:"BKG-SYNTHETIC",noticeCode:"N-SYNTHETIC",publicSummary:"Synthetic public update.\n<b>Literal text</b>",issuedAt:"2026-12-02T14:30:00Z",affectedFrom:"2027-03-05T11:00:00+01:00",affectedUntil:"2027-03-05T13:00:00+01:00"};
test("booking notice review and dispatch share a bounded versioned plain-text message with explicit Bosnian UTC dates",()=>{
 const before=structuredClone(facts),rendered=renderBookingDisruptionEmail({...facts,operationalSummary:"PRIVATE-NOTICE-CANARY"} as BookingDisruptionEmailFacts);
 assert.equal(rendered.subject,"Obavijest o rezervaciji BKG-SYNTHETIC");assert.match(rendered.text,/02\.12\.2026 14:30 UTC/);assert.match(rendered.text,/05\.03\.2027 10:00 UTC/);assert.match(rendered.text,/05\.03\.2027 12:00 UTC/);assert.ok(rendered.text.includes("<b>Literal text</b>"));assert.ok(!rendered.text.includes("PRIVATE-NOTICE-CANARY"));assert.deepEqual(facts,before);assert.ok(Object.isFrozen(rendered));
 const english=renderBookingDisruptionEmail({...facts,locale:"en",affectedFrom:null,affectedUntil:null});assert.equal(english.subject,"Notice about booking BKG-SYNTHETIC");assert.match(english.text,/2026-12-02 14:30 UTC/);assert.ok(!english.text.includes("Affected from"));assert.ok(!english.text.includes("Affected until"));assert.ok(!english.text.includes("2027-03-05"));
});
test("booking notice renderer rejects header injection, unsupported history versions and unsafe legacy timestamps",()=>{
 for(const change of [{bookingCode:"BKG\r\nBcc: other@example.invalid"},{noticeCode:"N\u0000bad"},{senderLabel:""},{rendererVersion:2},{locale:"unknown"},{issuedAt:"not-a-date"},{issuedAt:"+010000-01-01T00:00:00Z"},{affectedUntil:facts.affectedFrom},{publicSummary:"x".repeat(2001)},{publicSummary:"bad\u0000summary"}])assert.throws(()=>renderBookingDisruptionEmail({...facts,...change} as BookingDisruptionEmailFacts),TypeError);
});

test("booking notice dispatch preserves uncertain acceptance when an SMTP phase is missing or DATA was attempted",async()=>{
 const {bookingDisruptionFailureIsUncertain:uncertain}=await import("../src/booking-disruption-email.js");
 assert.equal(uncertain({code:"ECONNRESET"},true),true);
 assert.equal(uncertain({code:"ETIMEDOUT",command:"DATA"},true),true);
 assert.equal(uncertain({command:"DATA",responseCode:451},true),false);
 assert.equal(uncertain({command:"DATA",responseCode:550},true),false);
 for(const command of ["CONN","EHLO","STARTTLS","AUTH PLAIN","MAIL FROM","RCPT TO"])assert.equal(uncertain({command,code:"ETIMEDOUT"},true),false);
 assert.equal(uncertain({command:"QUIT",responseCode:500},true),true);
 assert.equal(uncertain({responseCode:550},true),true);
 assert.equal(uncertain(new TypeError("Invalid contact ciphertext"),false),false);
});
