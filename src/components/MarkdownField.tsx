// Campo de notas con vista Markdown (enlaces clicables, checklists interactivos y código) y edición al hacer clic.

import { Pencil } from 'lucide-react';
import { useEffect, useState } from 'react';
import { cx } from '../lib/format';
import { Markdown, toggleMarkdownCheck } from './Markdown';
import { AutoTextarea } from './ui';

export function MarkdownField({
	value,
	onSave,
	placeholder = 'Notas…',
	className,
	minHeightClass = 'min-h-[48px]',
}: {
	value: string | null | undefined;
	onSave: (next: string) => void;
	placeholder?: string;
	className?: string;
	minHeightClass?: string;
}) {
	const [editing, setEditing] = useState(false);
	const [draft, setDraft] = useState(value ?? '');

	useEffect(() => {
		if (!editing) setDraft(value ?? '');
	}, [value, editing]);

	const commit = () => {
		setEditing(false);
		if (draft.trim() !== (value ?? '').trim()) onSave(draft.trim());
	};

	const cancel = () => {
		setEditing(false);
		setDraft(value ?? '');
	};

	if (editing) {
		return (
			<div className={cx('ring-2 ring-accent/40', className)}>
				<AutoTextarea
					autoFocus
					value={draft}
					onChange={(e) => setDraft(e.target.value)}
					onBlur={commit}
					onKeyDown={(e) => {
						if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
							e.preventDefault();
							commit();
						} else if (e.key === 'Escape') {
							e.preventDefault();
							e.stopPropagation();
							cancel();
						}
					}}
					placeholder={placeholder}
					className={cx('w-full bg-transparent text-[13px] leading-5 outline-none', minHeightClass)}
				/>
				<div className="mt-1.5 flex items-center justify-between text-[11px] text-fg-3">
					<span>Markdown: **negrita**, `código`, - [ ] tarea, enlaces</span>
					<span>⌘↩ guardar</span>
				</div>
			</div>
		);
	}

	const empty = !(value ?? '').trim();

	return (
		<div
			role="button"
			tabIndex={0}
			onClick={(e) => {
				if ((e.target as HTMLElement).closest('a, button, input')) return;
				setEditing(true);
			}}
			onKeyDown={(e) => {
				if (e.key === 'Enter' || e.key === ' ') {
					e.preventDefault();
					setEditing(true);
				}
			}}
			className={cx('group relative cursor-text transition-colors', minHeightClass, className)}
		>
			{empty ? (
				<span className="text-fg-3">{placeholder}</span>
			) : (
				<>
					<Markdown
						source={value!}
						compact
						className="selectable pr-7"
						onToggleCheck={(idx, next) => onSave(toggleMarkdownCheck(value!, idx, next))}
					/>
					<button
						type="button"
						onClick={(e) => {
							e.stopPropagation();
							setEditing(true);
						}}
						title="Editar notas"
						aria-label="Editar notas"
						className="absolute top-2 right-2 hidden size-6 items-center justify-center rounded-md text-fg-3 group-hover:flex hover:bg-raised hover:text-fg"
					>
						<Pencil className="size-3" />
					</button>
				</>
			)}
		</div>
	);
}
