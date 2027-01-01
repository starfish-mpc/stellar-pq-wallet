import { useEffect, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

type ModalProps = {
    isOpen: boolean;
    onClose: () => void;
    title: string;
    children: ReactNode;
};

export function Modal({ isOpen, onClose, title, children }: ModalProps) {
    useEffect(() => {
        if (!isOpen) {
            return;
        }
        const handleKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                onClose();
            }
        };
        window.addEventListener('keydown', handleKey);
        return () => window.removeEventListener('keydown', handleKey);
    }, [isOpen, onClose]);

    if (!isOpen) {
        return null;
    }

    return createPortal(
        <div className="ws-modal-backdrop" onClick={onClose}>
            <div className="ws-modal" onClick={(e) => e.stopPropagation()}>
                <button className="ws-modal-close" onClick={onClose} aria-label="Close">
                    &times;
                </button>
                <h3 className="ws-modal-title">{title}</h3>
                <div>{children}</div>
            </div>
        </div>,
        document.body,
    );
}
