import { apiBase } from '../../authentication/Client/authClient';

/** The apps at /download, one per system. */
export type System = 'linux' | 'windows' | 'android' | 'apple';
export type AppDownload = { system: System; ready: boolean; kind?: 'file' | 'link' | 'build'; name?: string; size?: number; version?: string; updatedAt?: string };

export const systems: { system: System; title: string; devices: string; how: string; accept: string }[] = [
  { system: 'windows', title: 'Windows', devices: 'Windows 10 and 11', accept: '.exe,.msi',
    how: 'Open the file. If Windows says it protected your PC, press More info, then Run anyway. Then choose Till, or Normal PC app.' },
  { system: 'linux', title: 'Linux', devices: 'Ubuntu, Debian and Mint', accept: '.deb,.rpm,.AppImage',
    how: 'Open the file and press Install. The till opens with a code to type in Named Devices.' },
  { system: 'android', title: 'Android', devices: 'Phones and tablets', accept: '.apk',
    how: 'Open the file and press Install. Android may first ask you to allow apps from your browser.' },
  { system: 'apple', title: 'Apple', devices: 'iPhone, iPad and Mac', accept: '.dmg,.pkg',
    how: 'Open it and follow the steps on the screen.' },
];

export const fileAddress = (system: System) => `${apiBase}/downloads/${system}/file`;
export const shareAddress = (system: System) => `${window.location.origin}${import.meta.env.BASE_URL}download/${system}`;

export async function loadDownloads(): Promise<AppDownload[]> {
  const response = await fetch(`${apiBase}/downloads`);
  if (!response.ok) throw new Error('The list could not be loaded');
  return ((await response.json()) as { downloads: AppDownload[] }).downloads;
}

export const inMegabytes = (size: number) => `${Math.max(1, Math.round(size / 1048576))} MB`;

/** The system this page is open on, to show it first. */
export function ownSystem(agent: string, touchPoints = 0): System | undefined {
  if (/android/i.test(agent)) return 'android';
  if (/iphone|ipad|ipod|macintosh/i.test(agent) || (/mac os/i.test(agent) && touchPoints > 1)) return 'apple';
  if (/windows/i.test(agent)) return 'windows';
  if (/linux|x11/i.test(agent)) return 'linux';
  return undefined;
}
