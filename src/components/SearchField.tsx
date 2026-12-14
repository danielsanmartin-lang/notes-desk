// Campo de búsqueda unificado con ⌘F para enfocar y Esc para limpiar/salir.

import { Search, X } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { cx } from '../lib/format';
import { Kbd } from './ui';

export function SearchField({
	value,
	onChange,
	placeholder = 'Buscar…',
	ariaLabel,
	className,
}: {
	value: string;
	onChange: (v: string) => void;
	placeholder?: string;
	ariaLabel?: string;
	className?: string;
}) {
	const ref = useRef<HTMLInputElement>(null);

	useEffect(() => {
		const onKey = (e: KeyboardEvent) => {
			if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f') {
				e.preventDefault();
				ref.current?.focus();
				ref.current?.select();
			}
		};
		window.addEventListener('keydown', onKey);
		return () => window.removeEventListener('keydown', onKey);
	}, []);

	return (
		<label
			className={cx(
				'flex h-8 w-60 items-center gap-2 rounded-lg bg-hover px-2.5 text-fg-3 ring-accent/40 transition-[width] duration-200 focus-within:w-76 focus-within:bg-raised focus-within:ring-2',
				className,
			)}
		>
			<Search className="size-3.5 shrink-0" />
			<input
				ref={ref}
				value={value}
				onChange={(e) => onChange(e.target.value)}
				onKeyDown={(e) => {
					if (e.key !== 'Escape' || !value) return;
					e.stopPropagation();
					onChange('');
				}}
				placeholder={placeholder}
				aria-label={ariaLabel ?? placeholder}
				className="min-w-0 flex-1 bg-transparent text-[13px] text-fg outline-none placeholder:text-fg-3"
			/>
			{value ? (
				<button
					type="button"
					onClick={() => onChange('')}
					aria-label="Borrar la búsqueda"
					className="flex size-5 items-center justify-center rounded hover:bg-active hover:text-fg"
				>
					<X className="size-3.5" />
				</button>
			) : (
				<Kbd>⌘F</Kbd>
			)}
		</label>
	);
}
