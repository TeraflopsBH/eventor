<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { Editor, EditorContent } from '@tiptap/vue-3';
import { Extension, Mark, Node as EditorNode, type JSONContent } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { Plugin } from '@tiptap/pm/state';
import type { BookingEmailField, EmailBlock, EmailInline } from '../../../../../packages/contracts/email-document.js';
import { emailBodyToEditor, emailBodyFromEditor, emailInlineToEditor, emailInlineFromEditor, publicEditorLink, stableEmailValue } from './email-editor-codec';
type Value = readonly EmailBlock[] | readonly EmailInline[];
const props = defineProps<{ modelValue: Value; kind: 'body' | 'header' | 'plain'; label: string; disabled?: boolean;
  fields: readonly { key: BookingEmailField; label: string }[] }>();
const emit = defineEmits<{ 'update:modelValue': [value: Value]; validity: [valid: boolean] }>();
const { locale } = useI18n();
const tr = (en: string, bs: string) => locale.value === 'bs-BA' ? bs : en;
const editor = shallowRef<Editor | null>(null), notice = ref(''), version = ref(0), selectedField = ref('');
const pasteText = ref<string | null>(null), linkOpen = ref(false), linkValue = ref(''), dialogInput = ref<HTMLTextAreaElement | HTMLInputElement | null>(null), modal = ref<HTMLDialogElement | null>(null);
let stopped = false, suppress = false, lastValue = '', rejected = false, contentValid = true;
const body = computed(() => props.kind === 'body');
const controls = computed(() => { version.value; return { undo: editor.value?.can().undo() ?? false, redo: editor.value?.can().redo() ?? false,
  bold: editor.value?.isActive('bold') ?? false, italic: editor.value?.isActive('italic') ?? false, underline: editor.value?.isActive('underline') ?? false,
  strike: editor.value?.isActive('strike') ?? false, bulletList: editor.value?.isActive('bulletList') ?? false, orderedList: editor.value?.isActive('orderedList') ?? false }; });
const frozen = computed(() => props.disabled || !editor.value || pasteText.value!==null || linkOpen.value);
function source(): JSONContent {
  if (body.value) { const blocks = props.modelValue as readonly EmailBlock[]; return emailBodyToEditor(blocks.length ? blocks : [{ type: 'paragraph', id: crypto.randomUUID(), align: 'start', content: [] }]); }
  return emailInlineToEditor(props.modelValue as readonly EmailInline[], props.kind === 'plain');
}
function value(json: JSONContent): Value { return body.value ? emailBodyFromEditor(json) : emailInlineFromEditor(json, props.kind === 'plain'); }
function validity() { emit('validity', contentValid && pasteText.value === null && !linkOpen.value); }
function changed() {
  if (suppress || stopped || !editor.value) return;
  try { const result = value(editor.value.getJSON()); contentValid = true; lastValue = stableEmailValue(result); emit('update:modelValue', result); validity(); }
  catch { contentValid = false; notice.value = tr('Unsupported editor content. Reload or undo before saving.', 'Nepodržan sadržaj uređivača. Prije čuvanja učitajte ponovo ili poništite izmjenu.'); validity(); }
}
function plainJson(text: string): JSONContent[] {
  const lines = text.replace(/\r\n?/g, '\n').replace(/\t/g, '    ').split('\n');
  if (props.kind === 'header') {
    if (lines.length !== 1) throw new Error('header');
    return lines[0] ? [{ type: 'text', text: lines[0] }] : [];
  }
  return lines.map(line => ({ type: 'paragraph', attrs: { id: crypto.randomUUID(), align: 'start' }, content: line ? [{ type: 'text', text: line }] : [] }));
}
function insertPlain(text: string): boolean {
  if (!editor.value || props.disabled) return false;
  if ([...text].length > 24000 || /[\p{Cs}\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/u.test(text)) {
    notice.value = tr('Paste is too large or contains unsupported control characters.', 'Sadržaj je prevelik ili sadrži nepodržane kontrolne znakove.'); return false;
  }
  try { rejected = false; editor.value.chain().focus().insertContent(plainJson(text)).run(); return !rejected; }
  catch { notice.value = tr('Subject and preheader must remain on one line.', 'Predmet i uvodni sažetak moraju ostati u jednom redu.'); return false; }
}
function paste(event: ClipboardEvent): boolean {
  // Intercept DOM paste BEFORE ProseMirror parses clipboard HTML. Never put it in a DOM parser.
  event.preventDefault(); if (props.disabled || stopped) return true;
  const plain = event.clipboardData?.getData('text/plain') ?? '';
  if (!plain) { notice.value = tr('No plain-text representation is available. Paste plain text instead.', 'Nema tekstualnog prikaza. Zalijepite običan tekst.'); return true; }
  if ([...plain].length > 24000) { notice.value = tr('Paste exceeds24000 characters.', 'Sadržaj prelazi24000 znakova.'); return true; }
  if (event.clipboardData?.types.includes('text/html') || /\t|\r/.test(plain)) {
    pasteText.value = plain; emit('validity', false); void nextTick(() => dialogInput.value?.focus());
  } else insertPlain(plain);
  return true;
}
function acceptPaste() { if (pasteText.value !== null && insertPlain(pasteText.value)) { pasteText.value = null; validity(); } }
function closeDialog() { modal.value?.close(); pasteText.value = null; linkOpen.value = false; validity(); void nextTick(()=>editor.value?.commands.focus()); }
function link() {
  if (!editor.value || frozen.value || !body.value) return;
  linkValue.value = String(editor.value.getAttributes('link').href ?? ''); linkOpen.value = true; emit('validity', false); void nextTick(() => dialogInput.value?.focus());
}
function acceptLink() {
  try { const href = publicEditorLink(linkValue.value); editor.value?.chain().focus().setMark('link', { href }).run(); linkOpen.value = false; notice.value = ''; validity(); }
  catch { notice.value = tr('Use a public static HTTPS or simple email link without query, fragment or credentials.', 'Koristite javnu statičku HTTPS ili jednostavnu email poveznicu bez upita, fragmenta ili vjerodajnica.'); }
}
function insertField() {
  if (!editor.value || frozen.value || !props.fields.some(field => field.key === selectedField.value)) return;
  editor.value.chain().focus().insertContent({ type: 'emailField', attrs: { id: crypto.randomUUID(), key: selectedField.value } }).run();
  selectedField.value = '';
}
function clearPrivateView() {
  stopped = true; suppress = true; pasteText.value = null; linkValue.value = ''; linkOpen.value = false; notice.value = ''; selectedField.value = '';
  editor.value?.destroy(); editor.value = null;
}
defineExpose({ clearPrivateView });
onMounted(() => {
  const ids = Extension.create({
    name: 'emailIdentities',
    addGlobalAttributes() { return [
      { types: ['paragraph', 'heading', 'blockquote', 'bulletList', 'orderedList', 'listItem', 'horizontalRule'], attributes: { id: { default: null, renderHTML: attrs => ({ 'data-email-node': attrs.id }) } } },
      { types: ['paragraph', 'heading'], attributes: { align: { default: 'start', renderHTML: attrs => ({ 'data-email-align': attrs.align }) } } },
    ]; },
    addProseMirrorPlugins() { return [new Plugin({
      filterTransaction(transaction) {
        if (!transaction.docChanged) return true;
        let nodes = 0, characters = 0, blocks = 0; transaction.doc.descendants(node => { nodes++; if (node.isBlock) blocks++; if (node.isText) characters += [...(node.text ?? '')].length; });
        if (nodes <= 2000 && characters <= 24000 && blocks <= 200) return true;
        rejected = true; notice.value = tr('Editor limit reached; additional content was not inserted.', 'Dostignuta je granica uređivača; dodatni sadržaj nije umetnut.'); return false;
      },
      appendTransaction(transactions, _old, state) {
        if (!transactions.some(transaction => transaction.docChanged)) return null;
        const seen = new Set<string>(), transaction = state.tr;
        state.doc.descendants((node, position) => {
          if (!node.isBlock && node.type.name !== 'emailField') return;
          let id: unknown = node.attrs.id;
          if (typeof id !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id) || seen.has(id)) {
            id = crypto.randomUUID(); transaction.setNodeMarkup(position, undefined, { ...node.attrs, id });
          }
          seen.add(id as string);
        });
        // Keep identity steps with the user's history event so undo/redo restores the exact IDs.
        return transaction.docChanged ? transaction : null;
      },
    })]; },
  });
  const field = EditorNode.create({ name: 'emailField', inline: true, group: 'inline', atom: true, draggable: false,
    addAttributes() { return { id: { default: null }, key: { default: null } }; },
    renderHTML({ node }) { return ['span', { 'data-email-field': node.attrs.key, class: 'email-field', contenteditable: 'false' }, '{{' + String(node.attrs.key) + '}}']; },
  });
  const safeLink = Mark.create({ name: 'link', inclusive: false,
    addAttributes() { return { href: { default: null } }; },
    // Editor links are inert. Actual anchors are emitted only by the server renderer.
    renderHTML() { return ['span', { class: 'email-static-link' }, 0]; },
    addKeyboardShortcuts() { return { 'Mod-k': () => { link(); return true; } }; },
  });
  lastValue = stableEmailValue(props.modelValue);
  editor.value = new Editor({ content: source(), editable: !props.disabled, enableInputRules:false, enablePasteRules:false,
    extensions: [StarterKit.configure({ code: false, codeBlock: false, link: false, trailingNode: false,
      heading: body.value ? { levels: [1, 2, 3] } : false, blockquote: body.value ? {} : false,
      bulletList: body.value ? {} : false, orderedList: body.value ? {} : false, listItem: body.value ? {} : false,
      horizontalRule: body.value ? {} : false, bold: body.value ? {} : false, italic: body.value ? {} : false,
      underline: body.value ? {} : false, strike: body.value ? {} : false }), ids, field, ...(body.value ? [safeLink] : [])],
    editorProps: { attributes: { role: 'textbox', 'aria-label': props.label, 'aria-multiline': props.kind === 'header' ? 'false' : 'true' },
      transformPastedHTML: () => '',
      handleDOMEvents: { paste: (_view, event) => paste(event as ClipboardEvent), drop: (_view, event) => { event.preventDefault(); notice.value = tr('File and rich-content drop is unsupported. Use the text import or field picker.', 'Ispuštanje datoteka i bogatog sadržaja nije podržano. Koristite uvoz teksta ili izbor polja.'); return true; } },
      handleKeyDown: (_view, event) => {
        if (!body.value && (event.ctrlKey || event.metaKey) && ['b','i','u','k'].includes(event.key.toLowerCase())) { event.preventDefault(); return true; }
        if (props.kind === 'header' && event.key === 'Enter') { event.preventDefault(); notice.value = tr('Keep this header on one line.', 'Ovaj zaglavni tekst mora ostati u jednom redu.'); return true; }
        return false;
      },
    }, onUpdate: changed, onTransaction: () => { version.value++; },
  });
});
watch(() => stableEmailValue(props.modelValue), value => {
  if (!editor.value || stopped || value === lastValue) return;
  suppress = true; try { editor.value.commands.setContent(source(), { emitUpdate: false, errorOnInvalidContent: true }); lastValue = value; contentValid = true; validity(); }
  catch { contentValid = false; notice.value = tr('This saved source cannot be loaded without loss. Keep it unchanged.', 'Ovaj sačuvani sadržaj se ne može učitati bez gubitka. Sačuvajte ga neizmijenjenog.'); validity(); }
  finally { suppress = false; }
});
watch([()=>props.disabled,()=>pasteText.value!==null||linkOpen.value],([disabled,pending])=>editor.value?.setEditable(!disabled&&!pending));
watch([()=>pasteText.value!==null,linkOpen],async([paste,link])=>{if(!paste&&!link)return;await nextTick();if(modal.value&&!modal.value.open)modal.value.showModal();dialogInput.value?.focus();});
watch(() => props.label, label => editor.value?.setOptions({ editorProps: { ...editor.value.options.editorProps, attributes: { role: 'textbox', 'aria-label': label, 'aria-multiline': props.kind === 'header' ? 'false' : 'true' } } }));
onBeforeUnmount(clearPrivateView);
</script>

<template>
  <section class="email-editor" :aria-label="label">
    <p class="editor-label">{{label}}</p>
    <div class="editor-toolbar" role="toolbar" :aria-label="tr('Email editing controls','Kontrole uređivanja emaila')">
      <button class="button button-secondary" type="button" :disabled="frozen||!controls.undo" @click="editor?.chain().focus().undo().run()">{{tr('Undo','Poništi')}}</button>
      <button class="button button-secondary" type="button" :disabled="frozen||!controls.redo" @click="editor?.chain().focus().redo().run()">{{tr('Redo','Ponovi')}}</button>
      <template v-if="body">
        <button class="button button-secondary" type="button" :disabled="frozen" :aria-pressed="controls.bold" @click="editor?.chain().focus().toggleBold().run()">{{tr('Bold','Podebljano')}}</button>
        <button class="button button-secondary" type="button" :disabled="frozen" :aria-pressed="controls.italic" @click="editor?.chain().focus().toggleItalic().run()">{{tr('Italic','Kurziv')}}</button>
        <button class="button button-secondary" type="button" :disabled="frozen" :aria-pressed="controls.underline" @click="editor?.chain().focus().toggleUnderline().run()">{{tr('Underline','Podvučeno')}}</button>
        <button class="button button-secondary" type="button" :disabled="frozen" :aria-pressed="controls.strike" @click="editor?.chain().focus().toggleStrike().run()">{{tr('Strike','Precrtano')}}</button>
        <button class="button button-secondary" type="button" :disabled="frozen" @click="editor?.chain().focus().setParagraph().run()">{{tr('Paragraph','Pasus')}}</button>
        <button v-for="level in ([1,2,3] as const)" :key="level" class="button button-secondary" type="button" :disabled="frozen" @click="editor?.chain().focus().toggleHeading({level}).run()">{{tr('Heading','Naslov')}} {{level}}</button>
        <button class="button button-secondary" type="button" :disabled="frozen" :aria-pressed="controls.bulletList" @click="editor?.chain().focus().toggleBulletList().run()">{{tr('Bullet list','Lista s oznakama')}}</button>
        <button class="button button-secondary" type="button" :disabled="frozen" :aria-pressed="controls.orderedList" @click="editor?.chain().focus().toggleOrderedList().run()">{{tr('Numbered list','Numerisana lista')}}</button>
        <button class="button button-secondary" type="button" :disabled="frozen" @click="editor?.chain().focus().toggleBlockquote().run()">{{tr('Quote','Citat')}}</button>
        <button class="button button-secondary" type="button" :disabled="frozen" @click="editor?.chain().focus().setHorizontalRule().run()">{{tr('Divider','Razdjelnik')}}</button>
        <button class="button button-secondary" type="button" :disabled="frozen" @click="link">{{tr('Static link','Statička poveznica')}}</button>
        <button class="button button-secondary" type="button" :disabled="frozen" @click="editor?.chain().focus().unsetMark('link').run()">{{tr('Remove link','Ukloni poveznicu')}}</button>
      </template>
    </div>
    <label>{{tr('Typed field','Tipizirano polje')}}<select v-model="selectedField" :aria-label="tr('Typed field','Tipizirano polje')" :disabled="frozen"><option value="">{{tr('Choose a field','Odaberite polje')}}</option><option v-for="field in fields" :key="field.key" :value="field.key">{{field.label}}</option></select></label>
    <button class="button button-secondary" type="button" :disabled="frozen||!selectedField" @click="insertField">{{tr('Insert selected field','Umetni odabrano polje')}}</button>
    <EditorContent :editor="editor ?? undefined" />
    <p v-if="notice" class="form-error" role="alert">{{notice}}</p>
    <dialog v-if="pasteText!==null" ref="modal" class="editor-dialog" @cancel.prevent="closeDialog" :aria-label="tr('Review plain-text import','Pregledajte uvoz običnog teksta')">
      <p>{{tr('Formatting, images and active links will not be imported. Line endings become new lines and tabs become spaces. Review the plain text before inserting it.','Oblikovanje, slike i aktivne poveznice se ne uvoze. Završeci redova postaju novi redovi, a tabulatori razmaci. Pregledajte obični tekst prije umetanja.')}}</p>
      <label>{{tr('Plain text to import','Obični tekst za uvoz')}}<textarea ref="dialogInput" v-model="pasteText" maxlength="24000" :disabled="disabled" /></label>
      <button class="button button-primary" type="button" :disabled="disabled" @click="acceptPaste">{{tr('Insert reviewed plain text','Umetni pregledani obični tekst')}}</button>
      <button class="button button-secondary" type="button" @click="closeDialog">{{tr('Cancel import','Otkaži uvoz')}}</button>
    </dialog>
    <dialog v-if="linkOpen" ref="modal" class="editor-dialog" @cancel.prevent="closeDialog" :aria-label="tr('Public static link','Javna statička poveznica')">
      <label>{{tr('Public HTTPS or email address','Javna HTTPS ili email adresa')}}<input ref="dialogInput" v-model="linkValue" maxlength="2048" :disabled="disabled" /></label>
      <p>{{tr('Use a public static address. Personal invitation, admission and customer-action links are unsupported here.','Koristite javnu statičku adresu. Lične pozivnice, pristupnice i poveznice za korisničke radnje ovdje nisu podržane.')}}</p>
      <button class="button button-primary" type="button" :disabled="disabled" @click="acceptLink">{{tr('Apply static link','Primijeni statičku poveznicu')}}</button>
      <button class="button button-secondary" type="button" @click="closeDialog">{{tr('Cancel link','Otkaži poveznicu')}}</button>
    </dialog>
  </section>
</template>
<style scoped>
.email-editor{display:grid;gap:.65rem;min-width:0}.editor-label{font-weight:600;margin:0}.editor-toolbar{display:flex;flex-wrap:wrap;gap:.35rem}.editor-toolbar .button{padding:.4rem .6rem}.editor-dialog{display:grid;gap:.5rem;max-width:min(38rem,90vw);color:inherit;background:var(--panel-bg,#202020);border:1px solid var(--border-color,#999);padding:1rem}.editor-dialog:not([open]){display:none}.editor-dialog::backdrop{background:#0008}.email-editor input,.email-editor select,.email-editor textarea{min-width:0;max-width:100%;box-sizing:border-box}.email-editor :deep(.tiptap){min-height:4rem;max-height:28rem;overflow:auto;border:1px solid var(--border-color,#999);border-radius:.4rem;padding:.8rem;overflow-wrap:anywhere}.email-editor :deep(.tiptap:focus){outline:2px solid var(--accent-color,#f58a20);outline-offset:2px}.email-editor :deep(.email-field){padding:0 .2rem;border:1px solid currentColor;border-radius:.2rem;white-space:normal}.email-editor :deep(.email-static-link){text-decoration:underline}.email-editor :deep([data-email-align=center]){text-align:center}.email-editor :deep([data-email-align=end]){text-align:right}.email-editor button{white-space:normal}.editor-dialog textarea{min-height:8rem}
</style>
