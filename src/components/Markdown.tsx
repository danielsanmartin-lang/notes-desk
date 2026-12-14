// Markdown ligero: títulos, listas (incluidos checklists - [ ] / - [x]), párrafos, bloques de código,
// **negrita**, *cursiva*, `código` y [enlaces](url) o URLs sueltas. Se pinta con elementos de React, sin HTML crudo.

import { Check } from 'lucide-react';
import type { ReactNode } from 'react';
import { openExternal } from '../lib/bridge';
import { cx } from '../lib/format';

function inline(text: string, keyBase: string): ReactNode[] {
	const out: ReactNode[] = [];
	const re = /(`[^`]+`)|(\*\*[^*\n]+\*\*)|(\*[^*\n]+\*)|(\[[^\]]+\]\((https?:\/\/[^)\s]+)\))|(https?:\/\/[^\s)]+)/g;
	let last = 0;
	let m: RegExpExecArray | null;
	let i = 0;
	while ((m = re.exec(text))) {
		if (m.index > last) out.push(text.slice(last, m.index));
		const k = `${keyBase}-${i++}`;
		if (m[1]) out.push(<code key={k} className="rounded bg-hover px-1 py-px font-mono text-[0.92em]">{m[1].slice(1, -1)}</code>);
		else if (m[2]) out.push(<strong key={k} className="font-semibold text-fg">{inline(m[2].slice(2, -2), k)}</strong>);
		else if (m[3]) out.push(<em key={k} className="italic">{inline(m[3].slice(1, -1), k)}</em>);
		else {
			const url = m[5] ?? m[6];
			const label = m[4] ? m[4].slice(1, m[4].indexOf('](')) : url;
			out.push(
				<a
					key={k}
					href={url}
					onClick={(e) => {
						e.preventDefault();
						e.stopPropagation();
						openExternal(url);
					}}
					className="text-accent-text underline decoration-accent/40 underline-offset-2 hover:decoration-accent"
				>
					{label}
				</a>,
			);
		}
		last = m.index + m[0].length;
	}
	if (last < text.length) out.push(text.slice(last));
	return out;
}

interface ListNode {
	text: string;
	ordered: boolean;
	checked?: boolean;
	checkIndex?: number;
	children: ListNode[];
}

/** Quita la sección de instrucciones de instalación: con el actualizador ya no hace falta. */
export function stripInstallSection(md: string) {
	const lines = md.split('\n');
	const out: string[] = [];
	let skipLevel = 0;
	for (const line of lines) {
		const h = /^(#{1,6})\s+(.*)$/.exec(line);
		if (h) {
			if (skipLevel && h[1].length <= skipLevel) skipLevel = 0;
			if (!skipLevel && /^(install|instala)/i.test(h[2].trim())) {
				skipLevel = h[1].length;
				continue;
			}
		}
		if (!skipLevel) out.push(line);
	}
	return out.join('\n').trim();
}

/** Cambia el estado del `checkIndex`-ésimo checkbox (`- [ ]` / `- [x]`) respetando bloques de código. */
export function toggleMarkdownCheck(source: string, checkIndex: number, nextChecked: boolean): string {
	const lines = source.replace(/\r\n/g, '\n').split('\n');
	let inCode = false;
	let seen = 0;
	const out = lines.map((line) => {
		if (/^\s*```/.test(line)) {
			inCode = !inCode;
			return line;
		}
		if (inCode) return line;
		const m = /^(\s*(?:[-*+]|\d+[.)])\s+\[)([ xX])(\]\s*.*)$/.exec(line);
		if (!m) return line;
		if (seen++ !== checkIndex) return line;
		return `${m[1]}${nextChecked ? 'x' : ' '}${m[3]}`;
	});
	return out.join('\n');
}

export function Markdown({
	source,
	className,
	compact = false,
	onToggleCheck,
}: {
	source: string;
	className?: string;
	compact?: boolean;
	onToggleCheck?: (checkIndex: number, nextChecked: boolean) => void;
}) {
	const lines = source.replace(/\r\n/g, '\n').split('\n');
	const blocks: ReactNode[] = [];
	let para: string[] = [];
	let list: { root: ListNode[]; stack: { indent: number; node: ListNode }[] } | null = null;
	let key = 0;
	let checkCounter = 0;

	const flushPara = () => {
		if (para.length) blocks.push(<p key={key++} className={compact ? 'my-1 first:mt-0 last:mb-0' : 'my-2'}>{inline(para.join(' '), `p${key}`)}</p>);
		para = [];
	};
	const renderList = (nodes: ListNode[], k: string): ReactNode => {
		const Tag = nodes[0]?.ordered ? 'ol' : 'ul';
		const allChecks = nodes.every((n) => n.checked !== undefined);
		return (
			<Tag
				key={k}
				className={cx(
					compact ? 'my-1 space-y-0.5 first:mt-0 last:mb-0' : 'my-1.5 space-y-1',
					allChecks ? 'list-none pl-0.5' : nodes[0]?.ordered ? 'list-decimal pl-5' : 'list-disc pl-5 marker:text-fg-3',
				)}
			>
				{nodes.map((n, i) => (
					<li key={i} className={n.checked !== undefined ? 'list-none pl-0' : 'pl-0.5'}>
						{n.checked !== undefined ? (
							<div className="flex items-start gap-2">
								<button
									type="button"
									role="checkbox"
									aria-checked={n.checked}
									disabled={!onToggleCheck}
									onClick={(e) => {
										e.stopPropagation();
										onToggleCheck?.(n.checkIndex!, !n.checked);
									}}
									className={cx(
										'mt-[3px] flex size-3.5 shrink-0 items-center justify-center rounded-[4px] border transition-colors',
										n.checked ? 'border-accent bg-accent text-accent-fg' : 'border-fg-3/70 hover:border-accent',
										!onToggleCheck && 'cursor-default',
									)}
								>
									{n.checked && <Check className="size-2.5 stroke-[3]" />}
								</button>
								<span className={cx('min-w-0 flex-1', n.checked && 'text-fg-3 line-through')}>
									{inline(n.text, `${k}-${i}`)}
								</span>
							</div>
						) : (
							inline(n.text, `${k}-${i}`)
						)}
						{n.children.length > 0 && renderList(n.children, `${k}-${i}c`)}
					</li>
				))}
			</Tag>
		);
	};
	const flushList = () => {
		if (list) blocks.push(renderList(list.root, `l${key++}`));
		list = null;
	};

	for (let i = 0; i < lines.length; i++) {
		const line = lines[i];
		if (/^\s*```/.test(line)) {
			flushPara();
			flushList();
			const code: string[] = [];
			while (++i < lines.length && !/^\s*```/.test(lines[i])) code.push(lines[i].replace(/^\s{0,3}/, ''));
			blocks.push(
				<pre key={key++} className="selectable my-1.5 overflow-x-auto rounded-lg bg-hover px-3 py-2 font-mono text-[11.5px]">
					{code.join('\n')}
				</pre>,
			);
			continue;
		}
		const h = /^(#{1,6})\s+(.*)$/.exec(line);
		if (h) {
			flushPara();
			flushList();
			const cls = compact
				? 'mt-2 mb-0.5 first:mt-0 font-semibold text-fg'
				: h[1].length <= 2
					? 'mt-4 mb-1.5 font-display text-[13.5px] font-semibold text-fg'
					: 'mt-3 mb-1 text-[13px] font-semibold text-fg';
			blocks.push(<div key={key++} className={cls}>{inline(h[2], `h${key}`)}</div>);
			continue;
		}
		const li = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(line);
		if (li) {
			flushPara();
			const indent = li[1].replace(/\t/g, '  ').length;
			const chk = /^\[([ xX])\]\s*(.*)$/.exec(li[3]);
			const node: ListNode = chk
				? { text: chk[2], ordered: /\d/.test(li[2]), checked: chk[1].toLowerCase() === 'x', checkIndex: checkCounter++, children: [] }
				: { text: li[3], ordered: /\d/.test(li[2]), children: [] };
			list ??= { root: [], stack: [] };
			while (list.stack.length && list.stack.at(-1)!.indent >= indent) list.stack.pop();
			(list.stack.at(-1)?.node.children ?? list.root).push(node);
			list.stack.push({ indent, node });
			continue;
		}
		if (!line.trim()) {
			flushPara();
			const next = lines.slice(i + 1).find((l) => l.trim());
			if (list && !(next && /^\s*([-*+]|\d+[.)])\s+|^\s{2,}\S/.test(next))) flushList();
			continue;
		}
		if (list && /^\s{2,}\S/.test(line)) {
			const top = list.stack.at(-1)!.node;
			top.text += ` ${line.trim()}`;
			continue;
		}
		flushList();
		para.push(line.trim());
	}
	flushPara();
	flushList();
	return <div className={className}>{blocks}</div>;
}
