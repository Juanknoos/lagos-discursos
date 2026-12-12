# Publicar LAGOS en GitHub Pages

El paquete contiene la aplicación, GitHub Actions y una actualización SQL para el proyecto donde ya funciona **Importar Excel completo**. Usa los archivos de esta carpeta como raíz del repositorio. La publicación se construye con Node.js sin dependencias externas.

## 1. Actualiza Supabase

En el proyecto de LAGOS usa **SQL Editor → New query → Run** con el archivo completo `LAGOS_Actualizar.sql`. Incluye la actualización de directorios y la función administrativa para cambiar de encargado. El archivo se puede ejecutar si ya habías aplicado la actualización de directorios. La importación ya hecha queda disponible para la aplicación publicada.

## 2. Publica el código

1. Crea o usa un repositorio de GitHub llamado `lagos-discursos`. GitHub Free permite Pages con un repositorio público. Si necesitas mantener privado el código fuente, comprueba que tu plan permita Pages para repositorios privados. El sitio aloja la interfaz y el acceso a la base continúa sujeto a Supabase Auth y sus políticas.
2. Sube el contenido de la carpeta a la raíz del repositorio, incluida `.github/workflows/pages.yml`, en la rama `main`. El `.gitignore` excluye libros de Excel, exportaciones y respaldos. Inicializa y sube solo el código que trae este paquete.
3. En el repositorio abre **Settings → Pages → Build and deployment → Source → GitHub Actions**. Ve a **Actions → Publicar LAGOS → Run workflow** y espera al resultado. Abre la URL que aparece en el despliegue. Para una página de proyecto se verá como `https://tu-usuario.github.io/lagos-discursos/`.
4. En Supabase abre **Authentication → URL Configuration**. Pon la URL final, incluida la barra `/` al final, como **Site URL** y añádela a **Redirect URLs**. En LAGOS prueba inicio de sesión, un guardado y la descarga de Excel antes de usarlo a diario.

El código ya apunta al proyecto de LAGOS con la clave publicable. Para sustituir el proyecto, indica el par de variables que figura en `.env.example` al ejecutar la compilación. Las claves privilegiadas y la contraseña de PostgreSQL permanecen en los canales administrativos.

## 3. Instala la aplicación y prueba la recuperación

Abre la dirección HTTPS publicada. En Chrome o Edge, busca **Instalar** en la barra de direcciones o en el menú del navegador. En iPhone o iPad usa **Safari → Compartir → Añadir a pantalla de inicio**. Si el dispositivo pierde la conexión, LAGOS muestra una pantalla de reconexión. El service worker guarda únicamente esa pantalla.

Usa **Olvidé mi contraseña** con el correo autorizado y verifica que el enlace vuelva a la URL publicada y permita guardar una contraseña nueva. El servicio de email integrado de Supabase suele limitar los destinatarios a miembros del equipo del proyecto. Configura el SMTP del proyecto si el encargado usa otro correo o requiere entrega de producción.

## Exportaciones y respaldo

Desde **Administración → Descargar Excel** puedes obtener una copia legible de la agenda, el catálogo y los directorios. Para poder restaurar Supabase tras un incidente, sigue la guía de respaldo y restauración del CLI para guardar esquema, roles y datos en almacenamiento privado. Los ajustes de Auth, SMTP y URLs también se deben documentar para reconstruir el entorno. Prueba la restauración en un proyecto desechable antes de necesitarla.

- [Supabase · Guía de respaldo y restauración](https://supabase.com/docs/guides/platform/migrating-within-supabase/backup-restore)
- [Supabase · Correos de autenticación](https://supabase.com/docs/guides/auth/auth-smtp)
- [GitHub · Despliegue con un flujo de trabajo](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages)

## Cambiar el encargado

Desde **Supabase → Authentication → Users** crea y confirma la nueva cuenta. Copia el UID del encargado actual y el UID de la nueva cuenta. Un administrador del proyecto aplica la transferencia en el SQL Editor:

```sql
select lagos_private.transfer_manager(
  'UID_ANTERIOR'::uuid,
  'UID_NUEVO'::uuid
);
```

Prueba con las dos cuentas. La anterior pierde acceso a las filas de LAGOS desde el cambio y la nueva pasa a ser la única autorizada.

## Verificación local

Con Node.js 24 ejecuta `node --test domain.test.cjs` y `node build-pages.cjs`. La compilación deja `dist/index.html`, el manifiesto, el service worker, los iconos y la página sin conexión. Para actualizar el SQL consolidado ejecuta `node bundle-db.cjs`.
