/// <reference types="vite/client" />
/// <reference types="vite-plugin-pwa/client" />

/** Versión de package.json y commit de git con que se compiló (vite.config.ts). */
declare const __APP_VERSION__: string
declare const __APP_COMMIT__: string
interface ImportMetaEnv {
  /** Proyecto de Supabase. Sin estas dos variables la app funciona solo con el navegador, sin nube. */
  readonly VITE_SUPABASE_URL?: string;
  readonly VITE_SUPABASE_PUBLISHABLE_KEY?: string;
}
