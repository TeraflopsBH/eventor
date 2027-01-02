import type { components } from './generated/openapi.js';
import type { EmailDocument, EmailRender } from '../../../packages/contracts/email-document.js';
import type { EmailStudioCommand, EmailStudioContext, EmailStudioDetail, EmailStudioList, EmailStudioPolicyCommand, EmailStudioPolicyReceipt,
  EmailStudioReview, EmailStudioSelfTestCommand, EmailStudioSelfTestEvent, EmailStudioSelfTestHistory, EmailStudioSelfTestReceipt,
  EmailStudioSelfTestReview, EmailStudioVersionReceipt } from '../../../packages/contracts/email-studio.js';
type Mutable<T> = T extends readonly (infer Item)[] ? Mutable<Item>[] : T extends object ? { -readonly [Key in keyof T]: Mutable<T[Key]> } : T;
type EqualShape<A, B> = Mutable<A> extends B ? B extends Mutable<A> ? true : false : false;
type Assert<T extends true> = T;
type _Document = Assert<EqualShape<EmailDocument, components['schemas']['EmailStudioDocument']>>;
type _Render = Assert<EqualShape<EmailRender, components['schemas']['EmailStudioRender']>>;
type _Command = Assert<EqualShape<EmailStudioCommand, components['schemas']['EmailStudioCommand']>>;
type _Context = Assert<EqualShape<EmailStudioContext, components['schemas']['EmailStudioContext']>>;
type _Detail = Assert<EqualShape<EmailStudioDetail, components['schemas']['EmailStudioDetail']>>;
type _List = Assert<EqualShape<EmailStudioList, components['schemas']['EmailStudioList']>>;
type _PolicyCommand = Assert<EqualShape<EmailStudioPolicyCommand, components['schemas']['EmailStudioPolicyCommand']>>;
type _PolicyReceipt = Assert<EqualShape<EmailStudioPolicyReceipt, components['schemas']['EmailStudioPolicyReceipt']>>;
type _Review = Assert<EqualShape<EmailStudioReview, components['schemas']['EmailStudioReview']>>;
type _VersionReceipt = Assert<EqualShape<EmailStudioVersionReceipt, components['schemas']['EmailStudioVersionReceipt']>>;
type _TestCommand = Assert<EqualShape<EmailStudioSelfTestCommand, components['schemas']['EmailStudioSelfTestCommand']>>;
type _TestReview = Assert<EqualShape<EmailStudioSelfTestReview, components['schemas']['EmailStudioSelfTestReview']>>;
type _TestReceipt = Assert<EqualShape<EmailStudioSelfTestReceipt, components['schemas']['EmailStudioSelfTestReceipt']>>;
type _TestHistory = Assert<EqualShape<EmailStudioSelfTestHistory, components['schemas']['EmailStudioSelfTestHistory']>>;
type _TestEvent = Assert<EqualShape<EmailStudioSelfTestEvent, components['schemas']['EmailStudioTestEvent']>>;
