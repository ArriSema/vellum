import { ToolMode } from '../engine/pdf-models';
import { IconName } from '../ui/icon/icon.component';

export interface Tool {
  id: ToolMode;
  label: string;
  icon: IconName;
  hint: string;
  /** Said under its name in a menu, where the name is not enough. */
  about?: string;
}

export type GroupId = 'read' | 'pan' | 'edit' | 'mark' | 'convert' | 'pages' | 'sign' | 'redact' | 'protect' | 'view' | 'zoom';

/** One button of the ribbon, and the tools it is lit up for. */
export interface ToolGroup {
  id: GroupId;
  label: string;
  icon: IconName;
  title: string;
  tools: Tool[];
  danger?: boolean;
  /** Whether the row under the ribbon has its tools too. */
  inRow?: boolean;
}

const tool = (id: ToolMode, label: string, icon: IconName, hint: string, about?: string): Tool => ({ id, label, icon, hint, about });

export const GROUPS: ToolGroup[] = [
  {
    id: 'read',
    label: 'Read',
    icon: 'menu_book',
    title: 'Read, copy text, follow links and fill in forms',
    tools: [tool('select', 'Read', 'menu_book', 'Select and copy words, follow links, and fill in forms')]
  },
  {
    id: 'pan',
    label: 'Pan',
    icon: 'pan_tool',
    title: 'Move the page by dragging it',
    tools: [tool('pan', 'Pan', 'pan_tool', 'Drag the page to move it. Links still work')]
  },
  {
    id: 'edit',
    label: 'Edit',
    icon: 'edit',
    title: 'Change or add text, and crop',
    tools: [
      tool('text', 'Text', 'text_fields', 'Click a line to edit it, or an empty spot to add text', 'Change a line, or add one'),
      tool('crop', 'Crop', 'crop', 'Drag a box round what to keep', 'Hide the rest, or remove it')
    ]
  },
  {
    id: 'mark',
    label: 'Mark up',
    icon: 'ink_highlighter',
    title: 'Highlight, underline, strike out and comment',
    inRow: true,
    tools: [
      tool('highlight', 'Highlight', 'ink_highlighter', 'Drag over the words to highlight'),
      tool('underline', 'Underline', 'format_underlined', 'Drag over the words to underline'),
      tool('strikeout', 'Strike out', 'strikethrough_s', 'Drag over the words to strike out'),
      tool('comment', 'Comment', 'comment', 'Select the words to comment on, or click anywhere', 'On words, or anywhere')
    ]
  },
  { id: 'convert', label: 'Convert', icon: 'sync_alt', title: 'Make pictures, smaller PDFs or PDFs from pictures', tools: [] },
  {
    id: 'pages',
    label: 'Pages',
    icon: 'grid_view',
    title: 'Arrange, add, rotate, delete and split pages',
    tools: [tool('pages', 'Arrange all pages', 'grid_view', 'Drag pages to move them, or tick several to work on together', 'Move, rotate, copy and delete')]
  },
  {
    id: 'sign',
    label: 'Fill & sign',
    icon: 'signature',
    title: 'Fill in a form, sign, and make forms',
    tools: [
      tool('sign', 'Sign', 'signature', 'Click where your signature should go', 'Draw it, or use a picture'),
      tool('field', 'Make a form', 'ballot', 'Click or drag where a field should go. Fill it in under Read')
    ]
  },
  {
    id: 'redact',
    label: 'Redact',
    icon: 'ink_marker',
    title: 'Remove text and pictures for good',
    danger: true,
    inRow: true,
    tools: [
      tool('blackout', 'Blackout', 'ink_marker', 'Select words, or drag a box elsewhere (Shift to start one on words). Leaves a box', 'Gone, with a box in its place'),
      tool('erase', 'Erase', 'ink_eraser', 'Select words, or drag a box elsewhere (Shift to start one on words). Leaves no box', 'Gone, with no box'),
      tool('search', 'Search', 'person_search', 'Find text or personal details, and mark them all', 'Names, numbers and IDs at once')
    ]
  },
  {
    id: 'protect',
    label: 'Protect',
    icon: 'shield_lock',
    title: 'Set a password, flatten, and see what the file hides',
    tools: [tool('metadata', 'Hidden data', 'policy', 'See what the file says about its author and history, and take it out', 'Author, comments, attachments')]
  }
];
