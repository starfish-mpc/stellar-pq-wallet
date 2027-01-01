import {
    StandardConnectFeature,
    StandardConnectMethod,
    StandardDisconnectFeature,
    StandardDisconnectMethod,
    StandardEventsFeature,
    StandardEventsListeners,
    StandardEventsNames,
    StandardEventsOnMethod,
    Wallet,
} from '@wallet-standard/core';

import {
    WALLET_STANDARD_ERROR__USER__REQUEST_REJECTED,
    WalletStandardError,
} from '@wallet-standard/errors';

import type { SendRequest } from '../messaging.js';
import { StellarWallet, StellarWalletAccount, type StellarWalletFeatures } from './stellar.js';
import type { Account } from './types.js';

export class StandardWallet implements Wallet {
    #name = 'Stellar PQ Wallet';

    #icon = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAYAAACqaXHeAAAAB3RJTUUH6gwMCSY1bpG8dQAAF+FJREFUeNrtm3mU3UW17z+7qn5nPj1khAABQUYBUUAQEFzBIApGoiAXAWfXlYvXeZarXnmKinIXjohcvYJclUFFMIqROYBBBS4RGZQEMpOpOz2c6VdV+/1xhj7dSXckxvfeWs9a6/Q5Xb/f+dXe373ru3ftqgP/aP9/N/l7PfisGx6kIoIFnIqMmOgKRtNhUXKEQ+uEyyDMl4TFTuIHqoY/9oswqPWkmFZ9EKfeCGUj/OSVp/7dADC7+oHn37iM197wCFm1vKzu8Dh349r7FJHUGtNnNX65pvqQisxXIxpgfk31IRPilxPrehHSm09foD5n3VlzIkmivOr2WznzN7/6fxuAt163jNdd9ygPpoahaBhUZxc5awXxsu9CrOp7hmNcETEfVFUn1gRXKgkiIcbo1MgHN8f6coO+W1QB/JXPBrtJgx3yKX+qVzn1jlt2OQC7ZAqc/aPHGRKDRXGKqQomwfthDGUXTm8QvqASXwAejKSup+CqG9fJ4MMP0nfkC8nuNl396LD3miZIxIg+mknsxwZC7ZYyUHO4nMSYqkQv0Kew6OUL/u8DcM4P/0wFi6M9z4PLq09HjMHReGEULo1G5kc8SuqlmLcaGjJw/92suelGKqtWUpi7N3u8fgF9JxyNWtTXK0GcOLGgIf2V0/iRSsKykkIl8UlJo09Bg0BPtPz8xIX/5wF407UrGEXIEumJsNZatw91v1wseRqzq8ZcHCS+UwlEDcHms5issZv+5wHW/PRHjDz5ODbJYLJZYr1OaDQoHbw/e5z9WnqOPozg6yFUR4kGixOM6DdzPn56JOs3HVJXnsipmxsbfos4agj9JNx4ws4B8ZwAeNsPnmIoZLjB78m8zLP0xGAHxGmfrcUjk4r9fUg+5EX/TUWLaIok1ksu60ZWPcm6X93Ipt/eg4aAzedBFVVFRECEUK1irGPa8Ucz84yTyT9/L3xa88GnDgsicchI/F8njXLZnWUfhhJveqLIqGpYnkl5cZqhPzhuOP6svw8A51y9jsFocUQygqliTYaGH8LS42pnBsMXo8R9g6aIwbtSwaWDG1n16xtZf/vPCdUKrlAGQGPojC5IEwhjEIV0dBRbzDHrtHnMWjgPM72EHx31infqFIM+ZZWPDiXpjSWFqgSXV2KKRC9KH8LiY87bdQCc/721DEeHQXGoVI1zWZOmVU3IUD/WW/2iGj1RxQM+tcWiC2lF1i9ZxJpbr6e+cS02X0SMIYbQGlQQQJtwdP0FsQYNkTBaIzdnJjNfN49ppx6D5KymoyMeQ4IBkXinE/1wxfjfF4NQcT4pIt4r6kXpk4RFR5278wCc/921jAaHjZ4keqqZkivpkB80JXK2sVcD+7mAnq/GA97bfNaIxWxZdi/P/OIahv68DJvNYTJZiBHV2FG0DUC3+tqBpnWPEbSREuoNSofux+xzXkHxmAMhxhhq1ahOnRpF0O/lIheNuHTtXo2EtbmGm1YNvmqFhhP6Q8LNx77puQNw1S/X8+0nMuxTNnZLpjf21Ae0HDflh5L+j0XDxxTNxOhVsia6Qs4OP/1HVi76LzY9dBcigs0XQSPEbe3cVl+7eqXV3+5DASNgDLFSA6D3+MOYde7J5A6aQ6hWgvcNoxYRo1WDXvK8kdwXl/dUGpvzdTO75mRFTMMqXoAcddJzB+DMKzeb0ZiYcib60aSXfGPgLV74XJA4BzxirDeFgqsNrmb17dey7p6fEaqjJIUSKtJUvtu327ZvmVi7AOieFhHtmh6ta6aZr4WRKqaYY/ppL2HGWcdhdutt8oMGpxaMsNIJHx/I1f97et0xEGuuT12456h36WR6Tp4JxhgFvBFOdLWBpanK96LqHDSmSb6sCG7V7T/goUvfxqpbrwYUVyw3lWor3wWxSuvzBFFEZNyUAJl4CxojGiO23IweG350J3959xVsue5eRMTZck5FNY0a5zYI1xYrZolBjhPwRJ1U+Sk94Iyvre4jV/66MebcqJEYUm/zBSMJZuOy23n611cy/PQybCaPSbJjzL6dAcZJoNpy9fGjS5fnj/eNcWi1PEKIDQ/VBvlD9mLGm15G6WUHEDTEUKlGcThjQEO82lbju+874cLh5wzAmf859MtGNKeiMbjEYbM5u3nF71l525VsfvQuRAw2W0BjbFpcuh6lbarrUqobia4L2nL57gsT1Zft9IsIxhhCtYHGSOm4A5j+5uPJHz6HWKsHn6aA2sSYX9x/xLtOn0xPN9kF78OpxrigYmx1cANrllzNmqXXE+uteK6gwTeFbiuvYzYEbfa3GW4yR2xfH2eNyYDoxliJIWJyCQqMLHmCyh9W0L/gRfS84cXW9OdUlBjT8GqmaFNwgKIxWpfN8/RvvsXyW7+GsQ5X6OnMyVYmM6GNdYzxn3ZeQsvdW2C1MRpTuv13YmCceKUFUYwQI6acQ5xh41V3s+X79+KKGdGoJmqcMteZcjncHkxESIq9zb5J5nr3t5ou35XsdOJcEzDtdpj2pe08aYwcpevebQFWgND0ONuTa3qngooyJQMyxRRoK9ARfKLi0mLw7vksYyKKSNOLULR1X9vynWSn61MbOqE5t9trBBSiRtoOByA6bjKM4x+NzQG0ZYgdpbqTA9D1baXFaxMASFNPCIEJ4nQ+GBGSTELGOXwMzZy/y+ptwNqiWmMJPjBaqZGmHlXFiJDNZsnlsyAQfIQWUN2AN8fsElIURNEdIDA5AN3Os53YHUJg+rR++nrLxBg7/R05VKk3GmzavIWNmzZRLBTJ53P4LsAUICrWGoKPbBkYpK+vzIuOOJR95u6Fc5ah4WGWr1jJE08+RfCBvr5eoirbc+7x/CDs0P+nAqCLpzoWazdrDANbBvnUx9/Hey98O9VqDevsNm6Spp6165/l14vv5OtXXM3KVWsol0sdrxEF6xwjwyOUy0U+++kP8oYzF7DvPnPHPafRaPDbBx7kW1dew023LKZYyGGsGctxug3fJbwg23Hdv9oDGPtyF3G1O1QV55pfz2YzGLMtn2YyGfbf73nsv9/zOP/cMznznH/mnnsfoLevh+AD1hpGRiocfNDzufa/vsYB++8HgPe+mWdYQwgB5xwnnnAsJ55wLD/44Y28+30X4Ugw1qDabfPx8XR8jrH9toOi6Pa/ri3iaQ8eYkRVqdcb1Go1avU63vvO/fV6nZ5ymR9f8w32nrsH9XoDZy3VSo25c3fn1luu5YD996NWqzet4hzWCpVKBWstxhjSNMV7z3nnvJ6rrriUer3RSqMZCyMyXnQVdsiCUwPQeohMcq2DdGxWdj70iYs57CXzOX7eGRxz4um878OfYWS0QjabpV6v09/fz7/+y9sYGRnBWIOPgcsv/QzT+vup1evkcllGRka46N+/xPHzFnLMia/hlNPP4Sc3/ZIkSbDW0EhTzlx4Om9/6z8xsGWwOfWmkH2nw+DENKSbYUTGB/I2IW3YsIm/PPU0/X29xKg8+MDDDAwM8P2rLsfapqAvf9mx9PX2sGVwK6fOP4n5J5+E955cNkujkbLgrLdzx+33UO7vxYhhxdOrWXzbEr70+U/w4fdfgNAk3Pdd+HZ+fP1NpKnHmPFToWOfv4IEJ/WATmTWVkSZ9J6x9yRJyGWzndeMObO54+772bhpc4cvZs2aQX9fH416g7MWngaAb1WKvvCVb3DHnfex59w9yWdzZDIJpXKRmTOmcfEll/PoY0+SJI5GmrLP3nsx7+UnMDJSafLPhFgdlb8qD5hiCkjX366src2w20FXVVtZWKvgiaAKIYwlUUYMPnj6ens45ugXA5DNZEjTlJ/e9Et6ess0GikxRjRqkwQTR63W4MfX39RULjS94Lhjj8R7j5lCzR0EgR1wgE6ML50LbO+/GCM+BEIIhBjYuGEjLzzsYHabPatj5Q0bN7Fp8wCzZ89g9qwZzUeLsHLVGtat30gmcZ3yWXvMGCPOWR58aBlAZzrtu89cnLUd99eJAum2sv71AHQpr2wbDrsZto1NLpuhXC5S7ilTLhVZ8JpXcsXXvgDQiQp3Lfktw1sGmN7fT6GQ6yRRWwYGqVarzfk8AXAFrDUMbB0CmokTQH9/H5lshkjspOYtROnk3DL1JJhiLUDXekCmuIlODnDZFz/F5z/7UcRYEuuYPr0fgHq9QS6bZXhkhG98+2pyxRIhhnFaamfSNvusMePKZ7TXBt2jy5gcMm5O6lhk3MEUmDoRauko43PMSZmlv79/3P/tjY9sNkOj0eC8t76Hp5Y/TbFUYOvWYSrVKqViEYBp0/rIF3KEGBERBge3dryjVCoB0FMuAUKIAWMMg4NDpGlKoZAnxgn1gk6C8LdkgrRnwoQQ0w6wO2CYGCMbN21h8e13c9nlV/LEn1fQ21Mm9Z7NA4Ns3Li5A8DcuXuy+26zWPHMarLZDK9/7avJ57Ik2Qx/ePARfnffAxx5xGEABB9InGP50ytJvW8umyfIoy3hd3453FZ2grVFt00xY6v0/fGLLuGOu+6jp7dMmqZUqlXWP7uJ9es3kMtl6S2X8KEp/JYtgyx94CGet89c6vU62WyW17x6Pp/74leRcpkD938en/rkBwB4ZuVqTn7V2Sx8bfOghGlxwL33/Z7Euo6iY6tCkNgCZadJsPVdbTNSN/ltc1tzkD8vX8HSpX9g6e8f5ncPPsKfHv8LIyOjTJvWRy6Xw7dqCqpNwrruJ839/jarf/SDF/DSY17M0PAIn774Mr7/g+sA2Hvuntx3500ccfgLUFUyScLKVWu47c4lFIuFJp9MILzu5fbOAaBdZajtKb0dhs3n8+TLRYrFAsVigUIhj7UW7wOxq1QeYqCnp8zi2+/h7iW/xTlHrV6nWCyy6GfX8J4L38pBBz2fyy7/DuvWPwvArJkzsNZ2vO2r3/wumzcPkCRuuzZWATXyt6wFZCwKbHNpQtGy9RY1ElWJMXZeqopOpGKlE7YueO/HGRgYJJfNUqvV6ekp8x9f+gwPL72VO359A9P6+5qghUCMEWsNP7r+Z3znez+kv7+3k19sR/Tu0XYCAOmq3kzyiPZ1Y9rzY6zw2R5aRceWqV3RRKOSL+RY8fRqTnvdW3hm5WpyuSzQzBkymQzT+nvJZDJAc5q0E55r/vsnVCpVrJtAYTommWgneu1kUdRItVNXs3bi7kYzzW25Y5r6jv50vRQdC6Ha3gzTDqWENNBbLrNs2eMc9/LX8qXLvsmatetxznWSGhGhWq2xZu26Dld855uXMnevOQwNDWM764AuwyQGRNSoIMYMTgXApOgs/M7Q4yFwYFIs64pff12WL/oKSakfjc1qTgiRmTOm09dXJk09zjme3bCJkeGRsWxuHGbtYuXE1aRijSX1KUPDo8yeNYODDtiPuXvNoVAoMLh1iEcfe5JNmzZz26Ifc8D++wKw7NHHeOWC82g0UowYVCNiLX5rhZkXnMS0dxwXw2DFGGMeXfqiCw6dTM8piqL6GMKBqhpLexxkxSUdmFUVYwzrN2xkzbr1SKs4kkmSlvJdldoJu0Hdyrc5JMSIdY4Z0/up1mrcv/QP3HPvA80NYiPk8znq9QZvv+BDvOsd5zE8MsLMGdM58kWHc8dd91Es5FFtJj2SWHL7zwIfteVpT0zlAZMCIOhdYswZIa3Ss/dh5KbtQWPrBsQlHeGTjCMrmY4lYyceT3Ss8dvg3cq3wVFVfGhmeKVyaQwomglVJpNh2aOP8+Z3vr952CJGesrlZhao2jpPEEh27yV3yO7EeopYg6jcPhUAk3JAxsRbRKjH0LDZ3lk6+8Wn4eujiLFjCw9tCtdm/+3OqVa47Cyiuiq67TDdXkZ3Kxzaq8rQLKfHGMlms8ycOYMZ0/uZNXN6MwS2sz9rCJUGPa84BDujpOqjFWE0UZnycOGkAIxo7i+C3mzEEaqVsNcJ51KYtS+xXmmCMN6427aJpXRtb4NLa0NFxq1Wt5u0TuiKMeK9x/uA96GjvFhDrNTJ7D2d/jOPJlYbQYwgkVtGjH9mpwDISwNHvMQIqE9NUprOAWd9qmnBkCJiW6c/JsZ4ZZxmEzTaZsOzu9qkOpbTayeUjAdkgreINWgaUIXdPvQq7PQimkYrImSC+ULBT53tTwpAXZ2ra/KgIX5DrDG+OtyYdtAJHHzeJc1DTLVRjHWIdD1iwmmQHbZtMJJJHaoDavtdpGn50ToaInP+7QwKx+5HGK41MEZslK/WrD5ctzolApMCUJRK2EM3cMPaw//VEB8x1mV8ZWtj1pGv5vALv01xj/1pjAyg0TfzhG4j0aV/t5O0XL8bo/bCsvs0gU58zoSluDgLPuAHR8k+fzfm/seb6TnlUMJQtYGVjIk8eN8R//zeI7b20pNmptzNndRMb7hqM1HEWjQkxk8f1ezSiO4XtdEw+UIS04qsWXI9a+68lvqW9SSFMohFtb3g0Q5RbneUrkgg7cyoOzpsZyNUrEFjJIxUSWb1Mf2sE+hbcCTkrcZ6NcWSMapP9XjzkoaJW7xgjWq466h3TArApO4RVVAkeMGp2s0FqR1VUfcLNfa4UBtFjPi5p7zNzTzyFay+7WrW338zsTaMK5RaleQwTpFxLtIq13SK7qqdDYiJIVRpHaIUIYxWkVyGGa8/kWlnn4Dbo5cwUvFarTtxJmOi3tObugUV5weD4BT1OyoJTU6CurXpnoIPiA3YwTWx93jBX2QEj+LS4YGYlKaF55/zEQ7/wLeYfsRJ+MoosV5FjNtW++2QY5vTxpFjV3FDrCXW6vjRKuWXHsq+X/kXdn/vGbj+QgiDoxHFWTGNJPDJ5YXKiQ2rgwFsBK8CvZqbEoApmerc72+kGgyCIqLmBj8jLnAbyVHfpy7J5yK8MRJQk3qbzRtxmC2P3M3KRdcw9NQfJxyUnHB0ZnuAdPcbITZSYr1B6ZD9mHn2yZSOOxiIMdYqUZ06DBjVH2SDfKKaSVfdt9tWOWldj0QhRlF6cSw68vydBwDgzf+5nFFTxBJxqAzhbI6Gr0iGDPWXeiNfiqInqAYwMU1KBZfWR2XdkptZt/h66hvX43Kto7I6vnAn4+Z8+wSYQX3AV6pkd5vBrIXzmP7q4yDfOiormuBAJC5J0I+MmnB/yQu1jE/6ImkDIYgyIyZcf8wbd6TeX39Y+uzvrWZEMlgCiUZTlcRkaPhBMvTayjlB5BI1urdqg2jxtlBwfusG1iz+Seuw9CiuWG4yf4zbCmIMqJKOjGILeWadNo/ZZ7wcM6NMWmkelsYqgq6wwsc3ZRs/nuENoya4YpSYQvQCPaosPnYXHpbubm+55hlGguW7cQWvcfvRH6PdJFntN9W4VzKcrI65DweJnwyiBY1eTcZGclk7uupJ1v3qerYsvReNHpsvtNLfZg4PQqhUEWvpP/5oZp3xCvL7zyU2Kj6E1GJVII6IiZ8/tJJcuqxU8xuyqZmdGtliCY9cfhDzL3ycPpPlhmNe91xU2rkfTJx37TNUImRRiiHyrLNutqn69WTISG33urjPRuI7ogQiPthCTmzGmM3/8zvW/OyHjDzxGCaTweRyxFqd2GhQPPgA9vinhfQddQje16OvVhSjVhwYiVcljfSi0aw+u3cwrEq8m436UTXURSmK5efHvX5nVPnbfjLzxmv/zIg4rCoOpCK4rNTTUSxZGi/yRr4cLfOiBKJ6L4WcJTRk4IF7WXPT9VRWPk1h7j7s+boF9L7sJZAY9bXhIBYnBjT631iNH6668HBZlVEXk4Ko9yoaBMpRuPnE52bxXQpAu73hh48xJA5LJFFMRcTkSP2AOHpdY6FXvSRKPDBK80dTSbnoapvWycDDf6D/yBeS2226ppVhH9UnKgFj9LHE8LFB9T8vEana6ArE6FWiRykbYdFJZ+wK0XfNz+auO+dgZktKFs+f8DGVhlewATVR5ae/PPPwgxz6fmfMoEDSGNoqrlQMu59yCq5UDPWhIUEkcdYOJsh7bzv5lEOC6s9jVKsitlEX/7stjVgwCXNIdpnysIs8oLu98YZHqKhQiJHd1PC4wx3/5F/8PQfuQ69L+wejXBSNvkdMdEhUNUGiRG+Mfq0vMRcPhPrABV+9give9063b6nhnx211DAUMdw475W7Wty/709nR1WwUbEqUs2oK4pPR4wlK/7Q1OhlUf18sbo4Y/QDNSd/LBIYjj7JpaM+ilMvhpIz/HT+rlf8H+0frdn+N29+ESpV3uODAAAAAElFTkSuQmCC' as const;

    #sendRequest: SendRequest;
    #stellar: StellarWallet;

    #accounts: StellarWalletAccount[] = [];
    readonly #listeners: { [E in StandardEventsNames]?: StandardEventsListeners[E][] } = {};

    get version() {
        return '1.0.0' as const;
    }

    get name() {
        return this.#name;
    }

    get icon() {
        return this.#icon;
    }

    get chains() {
        return ['stellar:testnet', 'stellar:pubnet', 'stellar:futurenet'] as const;
    }

    get features(): StandardConnectFeature &
        StandardDisconnectFeature &
        StandardEventsFeature &
        StellarWalletFeatures {
        return {
            'standard:connect': {
                version: '1.0.0',
                connect: this.#connect,
            },
            'standard:disconnect': {
                version: '1.0.0',
                disconnect: this.#disconnect,
            },
            'standard:events': {
                version: '1.0.0',
                on: this.#on,
            },
            ...this.#stellar.features,
        };
    }

    get accounts() {
        return this.#accounts;
    }

    constructor(sendRequest: SendRequest) {
        if (new.target === StandardWallet) {
            Object.freeze(this);
        }

        this.#stellar = new StellarWallet(this, sendRequest);
        this.#sendRequest = sendRequest;
    }

    #connect: StandardConnectMethod = async ({ silent } = {}) => {
        const accounts = await this.#sendRequest<Account[] | null>({
            method: 'standard:connect',
            silent: Boolean(silent),
            hostname: window.location.hostname,
            origin: window.location.origin,
            title: document.title,
        });

        if (!accounts || accounts.length === 0) {
            if (silent) {
                return { accounts: this.#accounts };
            }
            throw new WalletStandardError(WALLET_STANDARD_ERROR__USER__REQUEST_REJECTED);
        }

        this.#accounts = accounts.map((account) => new StellarWalletAccount(account));
        this.#emit('change', { accounts: this.accounts });

        return {
            accounts: this.accounts,
        };
    };

    #disconnect: StandardDisconnectMethod = async () => {
        try {
            await this.#sendRequest({
                method: 'standard:disconnect',
                origin: window.location.origin,
            });
        } catch {
            // Ignore disconnect failures
        }
        this.#accounts = [];
        this.#emit('change', { accounts: this.accounts });
    };

    #on: StandardEventsOnMethod = (event, listener) => {
        this.#listeners[event]?.push(listener) || (this.#listeners[event] = [listener]);
        return (): void => this.#off(event, listener);
    };

    #emit<E extends StandardEventsNames>(event: E, ...args: Parameters<StandardEventsListeners[E]>): void {
        this.#listeners[event]?.forEach((listener) => listener.apply(null, args));
    }

    #off<E extends StandardEventsNames>(event: E, listener: StandardEventsListeners[E]): void {
        this.#listeners[event] = this.#listeners[event]?.filter((existingListener) => listener !== existingListener);
    }
}
