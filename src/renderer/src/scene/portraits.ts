// 界面用到的像素图标：员工头像和品牌乌贼标。
// 图片仍然走 Vite 的相对 URL 导入，不写死开发服务器地址。

import type { EmployeeId } from "../../../shared/world";

const urls = import.meta.glob("./assets/*.png", {
  eager: true,
  query: "?url",
  import: "default"
}) as Readonly<Record<string, string>>;

function urlOf(file: string): string | null {
  return urls["./assets/" + file] ?? null;
}

/** 员工头像（24×24 像素）。资源缺失时返回 null，由界面显示文字占位。 */
export function portraitUrl(id: EmployeeId): string | null {
  return urlOf("portrait-" + id + ".png");
}

/** 品牌乌贼标（16×16 像素）。 */
export function brandIconUrl(): string | null {
  return urlOf("icon-squid.png");
}
