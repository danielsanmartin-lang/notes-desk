import { AlertTriangle, RotateCcw, Sun } from 'lucide-react';
import { Component, type ErrorInfo, type ReactNode } from 'react';
import { Button } from './ui';

interface Props {
	resetKey?: string | number;
	onReset?: () => void;
	children: ReactNode;
}

interface State {
	error: Error | null;
}

/** Captura errores de renderizado de una vista o panel para no dejar la app en blanco. */
export class ErrorBoundary extends Component<Props, State> {
	state: State = { error: null };

	static getDerivedStateFromError(error: Error): State {
		return { error };
	}

	componentDidCatch(error: Error, info: ErrorInfo) {
		console.error('UI ErrorBoundary:', error, info);
	}

	componentDidUpdate(prevProps: Props) {
		if (this.state.error && prevProps.resetKey !== this.props.resetKey) {
			this.setState({ error: null });
		}
	}

	render() {
		if (!this.state.error) return this.props.children;
		return (
			<div className="flex flex-1 flex-col items-center justify-center p-8 text-center">
				<div className="mb-3 flex size-12 items-center justify-center rounded-2xl bg-danger-soft text-danger">
					<AlertTriangle className="size-6" />
				</div>
				<h2 className="font-display text-[16px] font-semibold">Algo ha fallado al mostrar esta sección</h2>
				<p className="mt-1 max-w-md text-[12.5px] text-fg-2">{this.state.error.message || 'Error inesperado de interfaz.'}</p>
				<div className="mt-4 flex gap-2">
					<Button icon={<RotateCcw className="size-3.5" />} onClick={() => this.setState({ error: null })}>
						Reintentar
					</Button>
					{this.props.onReset && (
						<Button
							variant="primary"
							icon={<Sun className="size-3.5" />}
							onClick={() => {
								this.setState({ error: null });
								this.props.onReset?.();
							}}
						>
							Ir a Inicio
						</Button>
					)}
				</div>
			</div>
		);
	}
}
