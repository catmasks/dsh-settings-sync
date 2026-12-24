/**
 * dsh-settings-sync 的客户端一半。
 * 在设置外壳里注册一个可见的「设置同步」页，经公开的 configForms 服务编辑 Host 的同一份配置。
 * 不读写原始 patch/package 文件，不调 pnpm，不碰秘密。
 *
 * 编辑模型：字段先存在本地草稿里，按「保存」才经 form.mutate() 一次性提交。
 * 改工作区路径会触发 Host 侧迁移（非 volatile 配置 => fiber 重载），期间锁定表单，
 * 直到新路径回显为 ready。
 *
 * 这个文件是构建入口：`pnpm run build` 把 src/client/ 下的模块打成仓库根的
 * client.js —— 那个产物才是 DSH 真正加载的东西。手改 client.js 会在下次构建时被覆盖。
 */
import { h } from "./core/runtime.js";
import { NS } from "./core/constants.js";
import { createPanelApi } from "./core/api.js";
import { messages } from "./core/locale.js";
import { createReaders } from "./data/readers.js";
import { SettingsSection } from "./components/section.js";

const SECTION_ID = "settings-sync";

/**
 * 设置页左侧导航图标：GitHub 标记（Simple Icons CC0，24×24）。
 *
 * shell 自己画设置导航，默认是一个齿轮；只有当一个条目的 id 也出现在
 * `settings.section.icon` 里，它才改用该条目的图标。所以这里的 id 必须与
 * 上面 `settings.section` 里的 id 一致，否则图标不会被采用。
 *
 * 用 `currentColor` 而不是固定色，明暗主题下都能跟随导航文字的颜色。
 */
const GITHUB_PATH =
  "M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12";

function SectionIcon(props) {
  const size = typeof props?.size === "number" ? props.size : 16;
  return h(
    "svg",
    {
      xmlns: "http://www.w3.org/2000/svg",
      viewBox: "0 0 24 24",
      width: size,
      height: size,
      fill: "currentColor",
      "aria-hidden": "true",
      focusable: "false",
      style: { display: "block", opacity: props?.active === false ? 0.75 : 1 },
    },
    h("path", { d: GITHUB_PATH }),
  );
}

export const inject = [
  "slots",
  "locale",
  "configForms",
  "remote",
  "remote.directoryPicker",
];

export function apply(ctx) {
  ctx.effect(
    () => ctx.locale.register(NS, messages),
    "settings-sync: locale",
  );

  // 运行时通道的读取与归一化都在 createReaders 里，这里把 HTTP 通道和 ctx 上的
  // 服务一起注入给面板组件。同源 HTTP 走浏览器全局的 fetch——客户端插件的 ctx 只暴露
  // inject 里声明的服务，读 ctx.fetch 会直接被动态上下文守卫拒绝，整个设置页都不会注册。
  const readers = createReaders(ctx, createPanelApi());

  return ctx.slots.inject("settings.section", () => {
    const disposeSection = ctx.slots.register(
      {
        name: "settings.section",
        id: SECTION_ID,
        order: 30,
        label: () => ctx.locale.bind(NS)("nav"),
        locale: NS,
        inject: () => ({ ...readers }),
      },
      SettingsSection,
    );

    // 导航图标单独一个槽位，按 section 的 id 关联。图标注册失败不能拖垮
    // 整个设置页（shell 会回退到默认齿轮），所以独立 try/catch。
    let disposeIcon;
    try {
      disposeIcon = ctx.slots.inject("settings.section.icon", () =>
        ctx.slots.register(
          {
            name: "settings.section.icon",
            id: SECTION_ID,
            locale: NS,
          },
          SectionIcon,
        ),
      );
    } catch (error) {
      try {
        console.error("[settings-sync] settings nav icon registration failed:", error);
      } catch (ignored) {
        /* 忽略：图标失败不影响页面 */
      }
    }

    return () => {
      if (typeof disposeIcon === "function") disposeIcon();
      if (typeof disposeSection === "function") disposeSection();
    };
  });
}
