// =====================================================================
//  Configuración de la app de horas y bonos
//
//  modo: 'demo'     → todo se guarda en ESTE navegador (para probar).
//                     Solo funciona abriéndola desde tu computador
//                     (INICIAR DEMO.bat). Publicada en internet, la página
//                     se niega a partir en demo.
//        'supabase' → datos reales en la nube (llenar los dos campos).
//
//  La clave pública de Supabase (anon / publishable) puede ir aquí: está
//  hecha para estar en la página. La seguridad está en la base de datos.
//  NUNCA pongas aquí la clave secreta (service_role / secret): la página
//  la detecta y se niega a funcionar.
// =====================================================================
window.HB_CONFIG = {
  modo: 'supabase',
  supabaseUrl: 'https://ccrgazqyqtfmxxhplldn.supabase.co',          // ej: 'https://abcdefgh.supabase.co'
  supabaseClavePublica: 'sb_publishable_d-DJYtfy9oz_VUkdp-cIRA_7HW8JF_r', // ej: 'sb_publishable_...' o la clave anon 'eyJ...'
  empresa: 'REMA TIP TOP · SPOT',
  linkApp: 'https://erickescalona-c7.github.io/horas-y-bonos-spot/'               // link público que se imprime en la hoja de claves (ej: 'https://horas-spot.netlify.app')
};
