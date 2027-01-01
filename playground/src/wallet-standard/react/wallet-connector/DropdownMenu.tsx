import { useEffect, useRef, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';

type GroupItem = {
    label: string;
    onSelect: () => void;
    checked?: boolean;
};

type DropdownMenuProps = {
    isOpen: boolean;
    onClose: () => void;
    groups: { options: GroupItem[] }[];
    triggerRef: RefObject<HTMLButtonElement | null>;
};

export function DropdownMenu({ isOpen, onClose, groups, triggerRef }: DropdownMenuProps) {
    const [position, setPosition] = useState({ top: 0, left: 0 });
    const menuRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        if (!isOpen) {
            return;
        }
        const updatePosition = () => {
            if (triggerRef.current) {
                const rect = triggerRef.current.getBoundingClientRect();
                setPosition({
                    top: rect.bottom + window.scrollY + 6,
                    left: rect.right + window.scrollX,
                });
            }
        };
        const handleOutside = (e: MouseEvent) => {
            const target = e.target as Node;
            if (
                menuRef.current &&
                !menuRef.current.contains(target) &&
                triggerRef.current &&
                !triggerRef.current.contains(target)
            ) {
                onClose();
            }
        };

        updatePosition();
        window.addEventListener('resize', updatePosition);
        window.addEventListener('mousedown', handleOutside);
        return () => {
            window.removeEventListener('resize', updatePosition);
            window.removeEventListener('mousedown', handleOutside);
        };
    }, [isOpen, onClose, triggerRef]);

    if (!isOpen || !triggerRef.current) {
        return null;
    }

    return createPortal(
        <div
            ref={menuRef}
            className="ws-dropdown"
            style={{ top: `${position.top}px`, left: `${position.left}px`, transform: 'translateX(-100%)' }}
        >
            <ul>
                {groups.map((group, groupIndex) => (
                    <li key={`group-${groupIndex}`}>
                        {group.options.map((option, optionIndex) => (
                            <button
                                key={`option-${groupIndex}-${optionIndex}`}
                                className="ws-dropdown-item"
                                onClick={() => {
                                    option.onSelect();
                                    onClose();
                                }}
                            >
                                <span className="ws-check">{option.checked ? '✓' : ''}</span>
                                <span>{option.label}</span>
                            </button>
                        ))}
                        {groupIndex < groups.length - 1 && <div className="ws-dropdown-sep" />}
                    </li>
                ))}
            </ul>
        </div>,
        document.body,
    );
}
