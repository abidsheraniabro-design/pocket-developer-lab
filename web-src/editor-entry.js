import { EditorView, basicSetup } from 'codemirror';
import { EditorState, Compartment } from '@codemirror/state';
import { keymap } from '@codemirror/view';
import { indentWithTab } from '@codemirror/commands';
import { openSearchPanel } from '@codemirror/search';
import { syntaxHighlighting, HighlightStyle, StreamLanguage } from '@codemirror/language';
import { tags } from '@lezer/highlight';

import { javascript } from '@codemirror/lang-javascript';
import { html } from '@codemirror/lang-html';
import { css } from '@codemirror/lang-css';
import { json } from '@codemirror/lang-json';
import { python } from '@codemirror/lang-python';
import { java } from '@codemirror/lang-java';
import { cpp } from '@codemirror/lang-cpp';
import { php } from '@codemirror/lang-php';
import { rust } from '@codemirror/lang-rust';
import { xml } from '@codemirror/lang-xml';
import { sql } from '@codemirror/lang-sql';
import { markdown } from '@codemirror/lang-markdown';
import { yaml } from '@codemirror/lang-yaml';

import { kotlin, csharp } from '@codemirror/legacy-modes/mode/clike';
import { go } from '@codemirror/legacy-modes/mode/go';
import { shell } from '@codemirror/legacy-modes/mode/shell';

import { unzipSync, zipSync, strToU8, strFromU8 } from 'fflate';

const pdlTheme = EditorView.theme({
  '&': {
    height: '100%',
    fontSize: '13px',
    backgroundColor: '#0b1119',
    color: '#dbe4ef'
  },
  '.cm-scroller': {
    fontFamily: 'ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace',
    lineHeight: '1.62',
    overflow: 'auto'
  },
  '.cm-content': { padding: '12px 0 80px', caretColor: '#3ddc97' },
  '.cm-gutters': {
    backgroundColor: '#0b1119',
    color: '#4f5b6b',
    border: 'none',
    paddingRight: '2px'
  },
  '.cm-lineNumbers .cm-gutterElement': { padding: '0 8px 0 10px', minWidth: '34px' },
  '.cm-activeLine': { backgroundColor: 'rgba(255,255,255,0.028)' },
  '.cm-activeLineGutter': { backgroundColor: 'transparent', color: '#93a0b1' },
  '.cm-selectionBackground, .cm-content ::selection': {
    backgroundColor: 'rgba(61,220,151,0.17) !important'
  },
  '&.cm-focused .cm-selectionBackground': { backgroundColor: 'rgba(61,220,151,0.2) !important' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: '#3ddc97', borderLeftWidth: '2px' },
  '.cm-matchingBracket, &.cm-focused .cm-matchingBracket': {
    backgroundColor: 'rgba(61,220,151,0.16)',
    outline: '1px solid rgba(61,220,151,0.45)'
  },
  '.cm-searchMatch': { backgroundColor: 'rgba(245,181,91,0.22)', outline: '1px solid rgba(245,181,91,0.35)' },
  '.cm-searchMatch.cm-searchMatch-selected': { backgroundColor: 'rgba(61,220,151,0.28)' },
  '.cm-panels': {
    backgroundColor: '#0d141d',
    color: '#e8eef6',
    borderTop: '1px solid rgba(255,255,255,0.08)'
  },
  '.cm-panels.cm-panels-bottom': { borderTop: '1px solid rgba(255,255,255,0.08)' },
  '.cm-textfield': {
    backgroundColor: '#121b26',
    border: '1px solid rgba(255,255,255,0.12)',
    borderRadius: '8px',
    color: '#e8eef6',
    padding: '5px 8px'
  },
  '.cm-button': {
    backgroundColor: '#1a2634',
    backgroundImage: 'none',
    border: '1px solid rgba(255,255,255,0.12)',
    borderRadius: '8px',
    color: '#e8eef6',
    padding: '5px 10px'
  },
  '.cm-tooltip': {
    backgroundColor: '#121b26',
    border: '1px solid rgba(255,255,255,0.12)',
    borderRadius: '10px',
    color: '#e8eef6'
  },
  '.cm-tooltip-autocomplete > ul > li[aria-selected]': {
    backgroundColor: 'rgba(61,220,151,0.16)',
    color: '#e8eef6'
  },
  '.cm-foldPlaceholder': {
    backgroundColor: '#1a2634',
    border: 'none',
    color: '#8d9bad',
    padding: '0 6px'
  },
  '.cm-panels input, .cm-panels button': { fontSize: '12px' }
}, { dark: true });

const pdlHighlight = HighlightStyle.define([
  { tag: tags.keyword, color: '#8b95ff' },
  { tag: [tags.controlKeyword, tags.moduleKeyword], color: '#8b95ff' },
  { tag: [tags.name, tags.deleted, tags.character, tags.propertyName, tags.macroName], color: '#dbe4ef' },
  { tag: [tags.function(tags.variableName), tags.labelName], color: '#7fe8bd' },
  { tag: [tags.color, tags.constant(tags.name), tags.standard(tags.name)], color: '#f5b55b' },
  { tag: [tags.definition(tags.name), tags.separator], color: '#dbe4ef' },
  { tag: [tags.typeName, tags.className, tags.number, tags.changed, tags.annotation, tags.modifier, tags.self, tags.namespace], color: '#5bb8f5' },
  { tag: [tags.operator, tags.operatorKeyword, tags.url, tags.escape, tags.regexp, tags.link], color: '#b9c0ff' },
  { tag: [tags.meta, tags.comment], color: '#5d6876', fontStyle: 'italic' },
  { tag: tags.strong, fontWeight: '700' },
  { tag: tags.emphasis, fontStyle: 'italic' },
  { tag: tags.strikethrough, textDecoration: 'line-through' },
  { tag: tags.heading, color: '#8b95ff', fontWeight: '700' },
  { tag: [tags.atom, tags.bool, tags.special(tags.variableName)], color: '#f5b55b' },
  { tag: [tags.processingInstruction, tags.string, tags.inserted], color: '#3ddc97' },
  { tag: tags.invalid, color: '#ff7373' },
  { tag: [tags.tagName, tags.angleBracket], color: '#8b95ff' },
  { tag: [tags.attributeName], color: '#f5b55b' },
  { tag: [tags.attributeValue], color: '#3ddc97' }
]);

const pdlLightTheme = EditorView.theme({
  '&': {
    height: '100%',
    fontSize: '13px',
    backgroundColor: '#f8fafc',
    color: '#0f172a'
  },
  '.cm-scroller': {
    fontFamily: 'ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace',
    lineHeight: '1.62',
    overflow: 'auto'
  },
  '.cm-content': { padding: '12px 0 80px', caretColor: '#059669' },
  '.cm-gutters': {
    backgroundColor: '#f1f5f9',
    color: '#64748b',
    border: 'none',
    paddingRight: '2px'
  },
  '.cm-lineNumbers .cm-gutterElement': { padding: '0 8px 0 10px', minWidth: '34px' },
  '.cm-activeLine': { backgroundColor: 'rgba(15,23,42,0.035)' },
  '.cm-activeLineGutter': { backgroundColor: 'transparent', color: '#0f172a' },
  '.cm-selectionBackground, .cm-content ::selection': {
    backgroundColor: 'rgba(16,185,129,0.22) !important'
  },
  '&.cm-focused .cm-selectionBackground': { backgroundColor: 'rgba(16,185,129,0.25) !important' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: '#059669', borderLeftWidth: '2px' },
  '.cm-panels': {
    backgroundColor: '#f1f5f9',
    color: '#0f172a',
    borderTop: '1px solid rgba(15,23,42,0.1)'
  },
  '.cm-textfield': {
    backgroundColor: '#ffffff',
    border: '1px solid rgba(15,23,42,0.16)',
    borderRadius: '8px',
    color: '#0f172a',
    padding: '5px 8px'
  },
  '.cm-button': {
    backgroundColor: '#e2e8f0',
    backgroundImage: 'none',
    border: '1px solid rgba(15,23,42,0.14)',
    borderRadius: '8px',
    color: '#0f172a',
    padding: '5px 10px'
  }
}, { dark: false });

const pdlLightHighlight = HighlightStyle.define([
  { tag: tags.keyword, color: '#6366f1' },
  { tag: [tags.controlKeyword, tags.moduleKeyword], color: '#6366f1' },
  { tag: [tags.name, tags.deleted, tags.character, tags.propertyName, tags.macroName], color: '#0f172a' },
  { tag: [tags.function(tags.variableName), tags.labelName], color: '#059669' },
  { tag: [tags.color, tags.constant(tags.name), tags.standard(tags.name)], color: '#d97706' },
  { tag: [tags.typeName, tags.className, tags.number, tags.annotation, tags.namespace], color: '#0284c7' },
  { tag: [tags.operator, tags.operatorKeyword, tags.url], color: '#4f46e5' },
  { tag: [tags.meta, tags.comment], color: '#64748b', fontStyle: 'italic' },
  { tag: [tags.processingInstruction, tags.string, tags.inserted], color: '#047857' },
  { tag: tags.invalid, color: '#dc2626' },
  { tag: [tags.tagName, tags.angleBracket], color: '#4f46e5' },
  { tag: [tags.attributeName], color: '#b45309' },
  { tag: [tags.attributeValue], color: '#047857' }
]);

window.PDL_EDITOR = {
  EditorView,
  EditorState,
  Compartment,
  keymap,
  basicSetup,
  indentWithTab,
  openSearchPanel,
  syntaxHighlighting,
  highlightStyle: pdlHighlight,
  lightHighlightStyle: pdlLightHighlight,
  theme: pdlTheme,
  lightTheme: pdlLightTheme,
  StreamLanguage,
  html,
  css,
  json,
  javascript,
  python,
  java,
  cpp,
  php,
  rust,
  xml,
  sql,
  markdown,
  yaml,
  legacy: { kotlin, csharp, go, shell },
  fflate: { unzipSync, zipSync, strToU8, strFromU8 }
};
