# LAGOS · Acceso privado con Supabase

Para publicar esta versión y actualizar el proyecto con un solo SQL, abre [INICIAR.md](INICIAR.md). El panel incluye sugerencias, visitas y actividad reciente. La administración permite descargar el Excel y la página de acceso proporciona recuperación de contraseña en la dirección publicada.

Abre `index.html` en un navegador moderno. Inicia sesión con la cuenta de LAGOS que se autorizó en Supabase. La sesión se mantiene en memoria mientras la página está abierta. Si recargas o cierras la página, tendrás que iniciar sesión otra vez. Puedes abrir la agenda de ejemplo por separado. La agenda de ejemplo usa datos ficticios y guarda sus cambios de prueba en el navegador.

En **Importación**, selecciona el Excel y pulsa **Importar Excel completo**. La agenda recibe las tres hojas mediante una operación y Supabase conserva las celdas de origen del lote. Los discursos y las salidas cuyo estado falta se muestran como **Sin estado**, sin contar como presentaciones. El resumen indica cuántas filas se agregaron, cuántas ya se conocían y si alguna quedó conservada en el lote debido a un dato que impide incorporarla. Esta acción requiere `supabase/migrations/202612110005_lagos_direct_import.sql`. La revisión manual sigue disponible en **Lotes guardados**.

En la sesión privada puedes programar desde el panel, el catálogo o una fecha del calendario. Desde el detalle de una actividad puedes editarla, cancelarla o reprogramarla. Al reprogramar se conserva la fecha anterior en el historial. En discursos y salidas programados con fecha cumplida también puedes **Confirmar presentación**. Estas acciones requieren `supabase/migrations/202612110003_lagos_agenda.sql`.

La quinta migración permite **Cambiar estado** directamente desde la actividad y **Eliminar** con confirmación. Una actividad eliminada desaparece de listas, calendario y conteos. Se conserva su vínculo con la fila de origen y repetir la importación del mismo archivo no la restaura.

En **Directorios** están **Congregaciones**, **Oradores** y **Arreglos**. Puedes buscar, abrir y editar las fichas importadas, agregar registros nuevos y consultar el historial vinculado a congregaciones y oradores. Los oradores admiten repertorio y estado activo o inactivo. Los arreglos conservan el horario original del Excel y admiten varios horarios estructurados. Al programar un discurso se sugieren los nombres del directorio. Para guardar fichas, aplica `supabase/migrations/202612110006_lagos_directory.sql`.

## Verificación y archivo autónomo

Desde la carpeta del proyecto, con Node.js instalado:

```sh
node --test domain.test.cjs
node build.cjs
```

El segundo comando genera `LAGOS.html`, que reúne la página, los estilos y los scripts en un solo archivo. La compilación no necesita paquetes externos. Puedes pasar un destino como primer argumento del comando.

Para repetir la prueba del navegador, instala Playwright con Chromium y ejecuta `node browser-check.cjs LAGOS.html`. Puedes configurar `LAGOS_CHROME` con la ruta a una instalación de Chrome.

El control de importación para el libro original se ejecuta con `node browser-import-check.cjs LAGOS.html "ruta/al/archivo.xlsx"`. Comprueba los totales previamente reconciliados, los filtros, el archivo inválido y que la lectura ocurra sin tráfico de red ni persistencia de las filas. El Excel se proporciona localmente a la prueba.

El control con API simulada se ejecuta con `node browser-cloud-check.cjs LAGOS.html "ruta/al/archivo.xlsx"`. Comprueba el inicio de sesión, la revisión del lote, las advertencias, la creación, la edición, la reprogramación y la cancelación. Este control intercepta las solicitudes a Supabase. Los datos de prueba y las filas del libro permanecen en el navegador durante el control.

## Alcance

El catálogo incluye 194 números, búsqueda, filtros, edición de título y exclusión temporal. La agenda permite crear, editar, cancelar y eliminar actividades, confirmar presentaciones, alternar el calendario mensual y la lista, y advertir sobre repeticiones, salidas simultáneas y fechas sin hora. El panel calcula la rotación con las presentaciones confirmadas en Lagos. Hay navegación adaptable y tema oscuro.

El archivo de prueba usa HTML, CSS y JavaScript. La vista previa implementa el mapeo documentado de `LAGOS`, `OTRAS` y `ARREGLOS`, con los valores de origen, tipos de celda, fechas, teléfonos, avisos, paginación y filtros. Para XLSX requiere un navegador con `DecompressionStream` para `deflate-raw` y Web Crypto. Si cambia la estructura del libro, se solicitará un archivo que conserve el formato revisado. La revisión marca estados desconocidos, cruces por fecha y orador, y títulos distintos para un mismo bosquejo.

La URL del proyecto y la clave publicable que usa el navegador están en `supabase-config.js`. El paso de autorización, las migraciones y los controles del proyecto están en [supabase/README.md](supabase/README.md). La entrega usa la aplicación JavaScript autónoma que se probó en Chrome. La migración al stack React/Vite queda pendiente. Verifica el envío real del correo de recuperación, la instalación en dispositivos y el acceso a los datos cuando publiques.
