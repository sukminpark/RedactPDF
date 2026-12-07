import type { Metadata } from 'next';
import { deploymentAssetPath } from '@/lib/deployment-path';
import './globals.css';

const title = '가림PDF - 학교생활기록부 PDF 개인정보 삭제';
const description = '학교생활기록부, 대입전형자료, 서술형·논술형 평가 답안지 PDF의 이름·주소·사진 등 개인정보를 찾아 검토하고 삭제합니다. 파일은 브라우저에서만 처리합니다.';

export const metadata: Metadata = {
  title,
  description,
  metadataBase: new URL(__PUBLIC_CANONICAL_URL__),
  alternates: {
    canonical: __PUBLIC_CANONICAL_URL__,
  },
  openGraph: {
    type: 'website',
    siteName: 'AI세특',
    title,
    description,
    url: __PUBLIC_CANONICAL_URL__,
  },
  icons: {
    icon: [
      { url: deploymentAssetPath("favicon.svg"), type: "image/svg+xml" },
      { url: deploymentAssetPath("favicon-32.png"), sizes: "32x32", type: "image/png" },
    ],
    shortcut: [{ url: deploymentAssetPath("favicon.ico"), type: "image/x-icon" }],
    apple: [{ url: deploymentAssetPath("apple-touch-icon.png"), sizes: "180x180", type: "image/png" }],
  },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="ko">
      <body className="antialiased">{children}</body>
    </html>
  );
}
