import { useState } from 'react';
import type { StellarWallet } from '../../core';

import { Modal } from './Modal';
import { WalletList } from './WalletList';

type DisconnectedProps = {
    onSelected: (wallet: StellarWallet) => Promise<void> | void;
    connecting?: boolean;
};

export function Disconnected({ onSelected, connecting }: DisconnectedProps) {
    const [isModalOpen, setIsModalOpen] = useState(false);

    async function handleSelect(wallet: StellarWallet) {
        setIsModalOpen(false);
        await onSelected(wallet);
    }

    return (
        <>
            <button className="ws-connect-btn" onClick={() => setIsModalOpen(true)} disabled={connecting}>
                {connecting ? 'Connecting...' : 'Connect Wallet'}
            </button>

            <Modal isOpen={isModalOpen} onClose={() => setIsModalOpen(false)} title="Connect a Stellar Wallet">
                <WalletList onSelect={handleSelect} />
            </Modal>
        </>
    );
}
