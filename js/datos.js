window.Datos = (function () {
  /* La lista ya no vive aquí: la custodia `reglas-contenido.js`, que es el
     archivo que usan a la vez el navegador y el Worker. Se reexporta tal cual
     —la misma referencia, no una copia— para que quien lea `Datos.CATEGORIAS`
     no tenga que cambiar. Esto obliga a cargar `reglas-contenido.js` antes que
     este archivo; si algún día se carga después, esto vale `undefined` y el
     enrutado por categoría deja de funcionar en silencio, así que se falla
     alto y en el momento de cargar. */
  if (!window.ReglasContenido) {
    throw new Error('datos.js necesita reglas-contenido.js cargado antes que él');
  }
  var CATEGORIAS = window.ReglasContenido.CATEGORIAS;

  var PROYECTOS = [];

  /* Los proyectos ya no viven aquí: llegan de contenido.json. Este módulo pasa
     de contenerlos a custodiarlos, que es lo que permite que el panel de
     administración los cambie sin tocar código. */
  function establecer(proyectos) {
    PROYECTOS.length = 0;
    proyectos.forEach(function (p) { PROYECTOS.push(p); });
    /* La portada tiene imagen propia, más ligera que las piezas: se resuelve
       una sola vez aquí para que el resto del sitio siga leyendo p.portadaUrl. */
    PROYECTOS.forEach(function (p) {
      p.portadaUrl = (p.tipo === 'video') ? p.poster : p.portada;
    });
  }

  /* Texto alternativo de la portada de un proyecto, para Google Imágenes y los
     lectores de pantalla. Es una función y no una propiedad de `p` a propósito:
     `p` es lo que el panel guarda, y no debe cargar con datos derivados. */
  var TIPOS_ALT = {
    'foto-stills': 'foto de stills',
    'editorial': 'editorial',
    'videoclip': 'videoclip',
    'cortometraje': 'cortometraje'
  };
  function textoAlt(p) {
    return p.titulo + ', ' + (TIPOS_ALT[p.categoria] || p.categoria) + ' de Lidia Luque';
  }

  function porId(id) {
    for (var i = 0; i < PROYECTOS.length; i++) {
      if (PROYECTOS[i].id === id) return PROYECTOS[i];
    }
    return null;
  }

  function porCategoria(categoria) {
    return PROYECTOS.filter(function (p) { return p.categoria === categoria; });
  }

  return {
    CATEGORIAS: CATEGORIAS,
    PROYECTOS: PROYECTOS,
    establecer: establecer,
    porId: porId,
    textoAlt: textoAlt,
    porCategoria: porCategoria
  };
})();
