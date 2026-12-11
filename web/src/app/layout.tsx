import type { Metadata } from "next";
export const metadata: Metadata = {
  title: "Kestrel CRM",
  description: "نمایشگر فروشگاه، لیدها و پیام‌رسانی برای فروشگاه‌های ووکامرس",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="fa" dir="rtl">
      <body>{children}</body>
    </html>
  );
}
