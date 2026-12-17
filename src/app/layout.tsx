import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: '대중교통 레이스',
  description: '실제 로드뷰와 대중교통으로 겨루는 도착 레이스',
};

export default function RootLayout({ children }: LayoutProps<'/'>) {
  return (
    <html lang="ko" className="h-full antialiased">
      <body className="flex min-h-full flex-col">{children}</body>
    </html>
  );
}
