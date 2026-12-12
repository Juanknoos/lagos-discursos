# Base privada de LAGOS

La migración `migrations/202612110001_lagos.sql` crea el catálogo de 194 bosquejos, la agenda, los directorios, los horarios múltiples, la auditoría y las tablas de importación. Las políticas RLS limitan el acceso al UUID activo del encargado. La función `lagos_stage_import` guarda un lote y sus valores originales en una transacción y devuelve el lote existente si se repite el SHA-256 del archivo.

La segunda migración `migrations/202612110002_lagos_review.sql` permite confirmar una fila de un lote y crear o vincular el registro de destino. Desde el SQL Editor ejecuta el archivo completo después de la primera migración. Los valores originales se conservan y la tabla `import_resolutions` guarda la decisión y el destino. Los discursos y salidas requieren un estado explícito. Si hay una sola coincidencia con una actividad existente, la fila queda vinculada a esa actividad conservando sus datos. Cuando coinciden varios registros, la revisión se detiene para que el encargado revise el historial. Los horarios de arreglos importados quedan como texto original.

La tercera migración `migrations/202612110003_lagos_agenda.sql` habilita la programación y edición de actividades desde la web privada. La función comprueba la autorización y la versión de la fila. Al reprogramar conserva el acto anterior y crea su reemplazo en la misma transacción. Una solicitud repetida con el mismo ID devuelve el resultado anterior. La cancelación actualiza el estado y conserva la actividad en el historial.

La cuarta migración `migrations/202612110004_lagos_bulk_review.sql` habilita **Incorporar por grupo**. Utiliza las mismas validaciones que la aprobación individual. Selecciona hasta 100 filas pendientes sin avisos por operación, conserva la trazabilidad y devuelve un resumen de incorporadas, vinculadas, pendientes y filas que requieren revisión. Los grupos de discursos y salidas requieren un estado explícitamente confirmado. La prueba `tests/bulk_review.sql` verifica que las filas con avisos y errores queden pendientes, y que el reintento conserve las resoluciones existentes.

La quinta migración `migrations/202612110005_lagos_direct_import.sql` habilita **Importar Excel completo**. Las celdas originales quedan en el lote, y los discursos y las salidas sin estado se incorporan como **Sin estado** sin suponer que fueron presentados. Permite conservar contactos sin congregación y actividades sin bosquejo. La misma migración añade el cambio directo de estado y la eliminación de la agenda. La prueba `tests/direct_import.sql` cubre la importación, los datos incompletos, la eliminación y el reintento sin duplicados.

La sexta migración `migrations/202612110006_lagos_directory.sql` habilita los guardados de **Directorios**. Conserva el historial por ID al renombrar fichas y guarda el nombre anterior de una congregación como alias. El guardado de cada ficha y sus datos relacionados se ejecuta en una sola transacción. `tests/directory.sql` verifica el reintento, los alias, el repertorio y los horarios múltiples en un proyecto desechable.

## Preparar un proyecto autorizado

1. Usa un proyecto dedicado a LAGOS. Aplica las migraciones pendientes en orden mediante el SQL Editor o el flujo de migraciones del CLI. Para una prueba de base de datos, usa un proyecto desechable y ejecuta `tests/access.sql`, `tests/review.sql` y `tests/agenda.sql` tras instalar las tres migraciones.
2. En Supabase Auth deshabilita el registro abierto y el inicio anónimo. Crea la cuenta del encargado por la vía administrativa y copia el UUID que figura en Authentication → Users. Añade el UUID a la tabla de autorizaciones mediante el SQL Editor con una cuenta administradora.

```sql
insert into lagos_private.authorized_users (user_id)
values ('REEMPLAZAR-CON-UUID-DEL-ENCARGADO'::uuid);
```

3. El navegador toma la URL y la clave publicable de `supabase-config.js`. Inicia sesión con el usuario autorizado. Comprueba que el catálogo muestre 194 bosquejos. Las credenciales privilegiadas se reservan para la administración. Una vez que exista una URL de la aplicación y esté disponible el formulario de recuperación, configura esa URL en Supabase Auth.
4. Para cambiar de encargado, primero crea su cuenta. En una transacción, desactiva la autorización actual y añade o reactiva la nueva. Después revoca las sesiones del antiguo encargado y comprueba que las solicitudes de la cuenta anterior ya carecen de acceso.

El inicio de sesión, la revisión del lote y la edición de la agenda se probaron con respuestas simuladas de la API. La ejecución de las pruebas SQL y el acceso con la cuenta real quedan pendientes. Verifica ambos antes de cargar el libro real.

- [Supabase · Row Level Security](https://supabase.com/docs/guides/database/postgres/row-level-security)
- [Supabase · Entorno local y CLI](https://supabase.com/docs/guides/local-development)
- [Supabase · Configuración de autenticación](https://supabase.com/docs/guides/auth/general-configuration)
