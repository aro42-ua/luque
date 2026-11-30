window.MovilGlobo = (function () {

  /* La esfera de la portada móvil en el DOM: pinta una tesela por trabajo,
     le aplica lo que calcula `MovilEsfera` (js/movil-esfera.js) y atiende el
     dedo, la rueda, el teclado y la ruta. Toda la matemática vive allí; aquí
     sólo se traduce a estilos y a eventos.

     Sustituye a la rejilla (`js/movil-hoja.js`, retirado el 2026-09-29). */

  /* Por encima de este brillo la tesela ya está lo bastante cerca del frente
     como para merecer la foto de 1500. Una vez cambiada no vuelve a la de
     250: la grande ya está en la caché y bajar sería gastar sin ganar nada. */
  var LUZ_GRANDE = 0.7;

  /* Menos de esto entre el `pointerdown` y el `pointerup` es un toque, no un
     arrastre. 8 px absorben el temblor de un dedo sin tragarse un giro corto. */
  var UMBRAL_TOQUE = 8;
  /* Con un solo trabajo no hay a dónde girar: el arrastre se resiste y el
     muelle lo devuelve. */
  var RESISTENCIA_SOLO = 0.35;
  /* Lo que tarda cada foto de la corona en VOLVER detrás de la portada, y el
     escalonado entre una y la siguiente. Tienen que casar con la transición de
     `.esfera-foto.saliendo` en css/luque.css: aquí sólo se usan para saber
     cuándo se puede quitar del DOM una foto que vuelve. La salida (480 ms,
     45 ms de escalonado) vive entera en el CSS. */
  var CORONA_MS = 260;
  var CORONA_PASO = 25;

  /* La absorción al cambiar de categoría (spec
     docs/superpowers/specs/2026-10-08-esfera-categorias-design.md): las que
     salen aceleran hacia el nudo, como tragadas; las que se quedan y las que
     entran deceleran hasta su sitio, con la curva de la casa. */
  var SALE_MS = 450;
  var SALE_CURVA = 'cubic-bezier(0.5, 0, 0.75, 0)';
  var QUEDA_MS = 600;
  var QUEDA_RETARDO = 120;
  var ENTRA_RETARDO = 150;
  var ENTRA_PASO = 30;
  var CURVA = 'cubic-bezier(0.16, 1, 0.3, 1)';
  var FUNDIDO_MS = 150;

  /* La animación de verdad, con la Web Animations API, como en el visor:
     `fill:'both'` para que durante el retardo se vea el punto de partida y,
     al terminar, el estilo en línea vuelve a mandar. */
  function animarDeVerdad(el, desde, hasta, ms, curva, alTerminar, retardo) {
    if (!(ms > 0) || !el.animate) {
      Object.keys(hasta).forEach(function (k) { el.style[k] = hasta[k]; });
      if (alTerminar) alTerminar();
      return function () {};
    }
    var a = el.animate([desde, hasta], {
      duration: ms, delay: retardo || 0, easing: curva || CURVA, fill: 'both'
    });
    a.onfinish = function () {
      a.cancel();
      if (alTerminar) alTerminar();
    };
    return function () { a.cancel(); };
  }

  var actual = null;

  /* La portada llega en 1500; su miniatura de 250 sale del mismo nombre,
     que es el que fija `herramientas/derivar_imagenes.py`. Un póster de
     vídeo u otra ruta sin ese sufijo se queda como está: pedir la grande
     es peor que no tener miniatura, pero mejor que una ruta inventada. */
  function miniaturaDe(url) {
    return /-1500\.\w+$/.test(url) ? url.replace(/-1500\.(\w+)$/, '-250.$1') : url;
  }

  function init(nodos, proyectos, opciones) {
    actual = crear(nodos, proyectos, opciones || {});
    return actual;
  }

  function crear(nodos, proyectos, opciones) {
    var raiz = nodos.raiz;
    var lista = nodos.lista;
    var fotograma = opciones.fotograma || function (cb) { return window.requestAnimationFrame(cb); };
    var reducido = opciones.reducido !== undefined
      ? opciones.reducido
      : window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    var medir = opciones.medir || function () {
      var r = raiz.getBoundingClientRect();
      return { ancho: r.width, alto: r.height };
    };
    var alAbrir = opciones.alAbrir || function () {};
    var animarCon = opciones.animar || animarDeVerdad;
    var animar = animarCon;

    var teselas = [];     // por índice en la lista COMPLETA
    var ramas = [];       // ídem: la rama que va del centro a cada tesela
    var nudo = null;
    var visibles = [];    // índices en la lista completa, en el orden de `puntos`
    var puntos = [];
    var estado = window.MovilEsfera.inicial([]);
    var categoria = null;
    var primeraGrande = true;
    var gesto = null;
    var congelado = false;
    var pendiente = false;
    var ultimoT = null;
    var recordado = null;
    /* La corona abierta: `{ i, fotos: [{ boton, centro }] }`, o null. */
    var corona = null;
    var capaCorona = null;
    /* Mientras dura la absorción, la esfera no atiende gestos. */
    var transicionando = false;
    /* Las cancelaciones de la absorción en curso y su generación: una
       absorción nueva corta la anterior, y los avisos tardíos de la vieja no
       sueltan el bloqueo ni anuncian (revisión final, 2026-10-08). */
    var enCurso = [];
    var generacion = 0;
    /* El selector de categorías (`MovilModos`), si la página trae su `<nav>`. */
    var modos = null;
    /* La primera ruta no anima: es la carga, detrás de la puerta. */
    var primeraRuta = true;

    function total() { return window.MovilEsfera.numero(proyectos.length - 1); }

    /* Las ramas: del centro de la esfera, una línea hasta cada portada, y un
       nudo donde se juntan todas (petición de Ángel, 2026-09-29). Van en una
       capa hermana de la lista y SIN contexto de apilamiento propio, para que
       cada rama pueda colarse en el orden justo por debajo de su tesela
       (ver `dibujar`). Son dibujo, no contenido: fuera del lector. */
    function pintarRamas() {
      var vieja = raiz.querySelector('.esfera-ramas');
      if (vieja) vieja.parentNode.removeChild(vieja);
      var capa = document.createElement('div');
      capa.className = 'esfera-ramas';
      capa.setAttribute('aria-hidden', 'true');
      nudo = document.createElement('span');
      nudo.className = 'esfera-nudo';
      capa.appendChild(nudo);
      ramas = proyectos.map(function (p) {
        var r = document.createElement('span');
        r.className = 'esfera-rama';
        r.dataset.id = p.id;
        capa.appendChild(r);
        return r;
      });
      raiz.insertBefore(capa, lista);

      /* La capa de la corona va DESPUÉS de la lista y por encima de las
         teselas (css/luque.css); no recibe toques salvo en sus fotos. */
      var viejaCorona = raiz.querySelector('.esfera-corona');
      if (viejaCorona) viejaCorona.parentNode.removeChild(viejaCorona);
      capaCorona = document.createElement('div');
      capaCorona.className = 'esfera-corona';
      capaCorona.setAttribute('role', 'group');
      capaCorona.setAttribute('aria-hidden', 'true');
      lista.parentNode.insertBefore(capaCorona, lista.nextSibling);
    }

    function pintar() {
      pintarRamas();
      lista.innerHTML = '';
      teselas = proyectos.map(function (p, i) {
        var li = document.createElement('li');
        li.className = 'esfera-tesela';
        li.dataset.id = p.id;
        li.dataset.indice = String(i);

        var boton = document.createElement('button');
        boton.type = 'button';
        boton.className = 'esfera-boton';
        boton.setAttribute('aria-label', 'Abrir el proyecto ' + p.titulo);

        var img = document.createElement('img');
        img.alt = window.Datos.textoAlt(p);
        img.decoding = 'async';
        img.draggable = false;
        img.src = miniaturaDe(p.portadaUrl);
        /* Si la foto no llega, la tesela se queda en gris con su número: un
           hueco numerado se lee como «falta esa», no como «la web está rota».
           Cambiar a la grande quita la marca, por si la pequeña falló y la
           grande sí llega. */
        img.addEventListener('error', function () { li.classList.add('sin-foto'); });
        img.addEventListener('load', function () { li.classList.remove('sin-foto'); });

        var velo = document.createElement('span');
        velo.className = 'esfera-velo';

        var num = document.createElement('span');
        num.className = 'esfera-numero';
        num.setAttribute('aria-hidden', 'true');
        num.textContent = window.MovilEsfera.numero(i);

        boton.appendChild(img);
        boton.appendChild(velo);
        boton.appendChild(num);
        li.appendChild(boton);
        lista.appendChild(li);
        return li;
      });
    }

    /* Rehace la esfera para una categoría (`null` = todas). Las de otras
       categorías salen con `hidden` y las que quedan se reparten por TODA la
       superficie, conservando su número de la lista completa. */
    function reconstruir(cat, animado) {
      cerrarCorona(false);
      /* Las que están A LA VISTA, que no siempre son las de `visibles`: con
         una absorción en curso, las que salían siguen en pantalla. Y dónde
         están se lee de la pantalla (`getComputedStyle`), no del estilo en
         línea, que ya guarda el destino de la absorción anterior. */
      var previos = [];
      proyectos.forEach(function (p, i) { if (!teselas[i].hidden) previos.push(i); });
      var vivos = transicionando;
      var antes = {};
      if (animado) previos.forEach(function (i) { antes[i] = vivos ? estiloAhora(i) : estiloDe(i); });
      cortarAbsorcion();
      categoria = cat;
      visibles = [];
      proyectos.forEach(function (p, i) {
        var dentro = cat === null || p.categoria === cat;
        teselas[i].hidden = !dentro;
        ramas[i].hidden = !dentro;
        if (dentro) visibles.push(i);
      });
      nudo.hidden = !visibles.length;
      puntos = window.MovilEsfera.reparto(visibles.length);
      estado = window.MovilEsfera.inicial(puntos);
      dibujar();
      var m = medir();
      if (!animado || !previos.length || !m.ancho || !m.alto) { anunciar(); return; }
      absorber(previos, antes);
    }

    function estiloAhora(i) {
      var cs = function (el) { return window.getComputedStyle(el); };
      var li = cs(teselas[i]), velo = cs(teselas[i].querySelector('.esfera-velo')), rama = cs(ramas[i]);
      return { t: li.transform, o: li.opacity, v: velo.opacity, rt: rama.transform, rw: rama.width, ro: rama.opacity };
    }

    function cortarAbsorcion() {
      generacion++;
      var c = enCurso;
      enCurso = [];
      c.forEach(function (cortar) { cortar(); });
      transicionando = false;
    }

    function estiloDe(i) {
      return {
        t: teselas[i].style.transform,
        o: '1',
        v: teselas[i].querySelector('.esfera-velo').style.opacity || '0',
        rt: ramas[i].style.transform,
        rw: ramas[i].style.width,
        ro: ramas[i].style.opacity || '0'
      };
    }

    /* La tesela hecha un punto en el nudo: encogida al 10 % en el centro de
       la esfera, de frente. */
    function enElNudo() {
      var g = window.MovilEsfera.geometria(medir());
      var ancho = g.tesela, alto = g.tesela * 1.25;
      return 'translate3d(' + (g.cx - ancho / 2).toFixed(1) + 'px,' + (g.cy - alto / 2).toFixed(1) +
        'px,0) scale(0.1000) perspective(' + Math.round(ancho * 3) + 'px) rotateY(0.00deg) rotateX(0.00deg)';
    }

    function absorber(previos, antes) {
      var salen = previos.filter(function (i) { return visibles.indexOf(i) < 0; });
      var entran = visibles.filter(function (i) { return previos.indexOf(i) < 0; });
      var quedan = visibles.filter(function (i) { return previos.indexOf(i) >= 0; });

      /* Con movimiento reducido no se mueve nada: las que salen ya están
         escondidas y la esfera nueva entra con un fundido corto. */
      if (reducido) {
        animar(lista, { opacity: '0' }, { opacity: '1' }, FUNDIDO_MS, 'ease');
        anunciar();
        return;
      }

      var pendientes = 0;
      var gen = generacion;
      transicionando = true;
      /* Cada animación se apunta para poder cortarla si llega otra categoría. */
      function animar() {
        var cortar = animarCon.apply(null, arguments);
        enCurso.push(cortar);
        return cortar;
      }
      function una() {
        pendientes++;
        return function () {
          if (gen !== generacion) return;      // aviso tardío de una absorción cortada
          pendientes--;
          if (pendientes === 0) { transicionando = false; enCurso = []; anunciar(); }
        };
      }
      var nudoT = enElNudo();
      /* `pendientes` arranca en 1 y se suelta al final: con una animación que
         termina al instante, el contador no puede llegar a 0 antes de haber
         lanzado todas. */
      var fin = una();

      salen.forEach(function (i) {
        var li = teselas[i], rama = ramas[i];
        li.hidden = false;
        rama.hidden = false;
        var hecho = una();
        /* La tesela ENTERA se desvanece, no sólo su velo: en el iPhone de
           Ángel el velo amarillo de dentro no la tapaba a tiempo y se veía un
           rectángulo pequeño en el nudo (2026-10-08). La opacidad del propio
           elemento que se transforma es la que todos los móviles respetan. */
        animar(li, { transform: antes[i].t, opacity: antes[i].o }, { transform: nudoT, opacity: '0' },
               SALE_MS, SALE_CURVA, function () {
          if (gen === generacion) li.hidden = visibles.indexOf(i) < 0;
          hecho();
        });
        animar(li.querySelector('.esfera-velo'), { opacity: antes[i].v }, { opacity: '1' },
               SALE_MS, SALE_CURVA);
        animar(rama, { transform: antes[i].rt + ' scaleX(1)', opacity: antes[i].ro },
               { transform: antes[i].rt + ' scaleX(0)', opacity: '0' }, SALE_MS, SALE_CURVA,
               function () { if (gen === generacion) rama.hidden = visibles.indexOf(i) < 0; });
      });

      quedan.forEach(function (i) {
        var li = teselas[i], rama = ramas[i];
        animar(li, { transform: antes[i].t, opacity: antes[i].o }, { transform: li.style.transform, opacity: '1' },
               QUEDA_MS, CURVA, una(), QUEDA_RETARDO);
        animar(li.querySelector('.esfera-velo'), { opacity: antes[i].v },
               { opacity: li.querySelector('.esfera-velo').style.opacity }, QUEDA_MS, CURVA, null, QUEDA_RETARDO);
        animar(rama, { transform: antes[i].rt, width: antes[i].rw, opacity: antes[i].ro },
               { transform: rama.style.transform, width: rama.style.width, opacity: rama.style.opacity },
               QUEDA_MS, CURVA, null, QUEDA_RETARDO);
      });

      entran.forEach(function (i, k) {
        var li = teselas[i], rama = ramas[i];
        var retardo = ENTRA_RETARDO + k * ENTRA_PASO;
        animar(li, { transform: nudoT, opacity: '0' }, { transform: li.style.transform, opacity: '1' },
               QUEDA_MS, CURVA, una(), retardo);
        animar(li.querySelector('.esfera-velo'), { opacity: '1' },
               { opacity: li.querySelector('.esfera-velo').style.opacity }, QUEDA_MS, CURVA, null, retardo);
        animar(rama, { transform: rama.style.transform + ' scaleX(0)', opacity: '0' },
               { transform: rama.style.transform + ' scaleX(1)', opacity: rama.style.opacity },
               QUEDA_MS, CURVA, null, retardo);
      });

      fin();
    }

    function cambiarAGrande(li, p) {
      var img = li.querySelector('img');
      if (img.dataset.grande) return;
      img.dataset.grande = '1';
      if (primeraGrande) {
        img.setAttribute('fetchpriority', 'high');
        primeraGrande = false;
      }
      img.src = p.portadaUrl;
    }

    function dibujar() {
      if (!visibles.length) return;
      var medidas = medir();
      /* Una raíz sin medidas es una esfera que todavía no se ve: en
         index.html `init` corre antes de que `Movil.init` ponga
         `body.es-movil`, con `.hoja` aún en `display:none`. Dibujar ahí
         dejaría todas las teselas a 0 px; se espera al `redibujar()` que
         llega cuando el lado móvil se enciende. */
      if (!medidas.ancho || !medidas.alto) return;
      var g = window.MovilEsfera.geometria(medidas);
      var ancho = g.tesela;
      var alto = g.tesela * 1.25;
      var proy = window.MovilEsfera.proyectar(estado, puntos, medidas);
      var centro = 'translate3d(' + g.cx.toFixed(1) + 'px,' + g.cy.toFixed(1) + 'px,0)';
      /* El nudo está en el centro de la esfera, o sea a media profundidad:
         el mismo `z` que tendría una tesela en el ecuador. */
      nudo.style.transform = centro;
      nudo.style.zIndex = '1000';
      proy.forEach(function (pr, k) {
        var i = visibles[k];
        var li = teselas[i];
        li.style.width = ancho.toFixed(1) + 'px';
        li.style.height = alto.toFixed(1) + 'px';
        /* Todo en una escritura. `perspective()` dentro del propio `transform`
           da la curva a esta tesela sola, sin `preserve-3d` en el contenedor:
           en Safari de iPhone el 3D anidado parpadea y cruza capas. */
        li.style.transform =
          'translate3d(' + (pr.x - ancho / 2).toFixed(1) + 'px,' +
                           (pr.y - alto / 2).toFixed(1) + 'px,0) ' +
          'scale(' + (pr.escala * (corona && corona.i === i ? window.MovilCorona.ENCOGIDA : 1)).toFixed(4) + ') ' +
          'perspective(' + Math.round(ancho * 3) + 'px) ' +
          'rotateY(' + pr.inclinacion.y.toFixed(2) + 'deg) ' +
          'rotateX(' + pr.inclinacion.x.toFixed(2) + 'deg)';
        /* Pares para las ramas, impares para las teselas: así cada rama cae
           JUSTO por debajo de su tesela y por encima de todo lo que está más
           atrás, que es lo que hace que la rama de una portada de delante
           cruce por encima de las de detrás y se esconda bajo la suya. */
        li.style.zIndex = String(2 * pr.z + 1);
        li.querySelector('.esfera-velo').style.opacity = (1 - pr.luz).toFixed(3);

        var rama = ramas[i];
        var dx = pr.x - g.cx;
        var dy = pr.y - g.cy;
        rama.style.width = Math.hypot(dx, dy).toFixed(1) + 'px';
        rama.style.transform = centro + ' rotate(' + Math.atan2(dy, dx).toFixed(4) + 'rad)';
        rama.style.zIndex = String(2 * pr.z);
        rama.style.opacity = (0.7 * pr.luz).toFixed(3);

        var detras = !pr.visible;
        if (li.classList.contains('detras') !== detras || !li.dataset.pintada) {
          li.dataset.pintada = '1';
          li.classList.toggle('detras', detras);
          var b = li.querySelector('button');
          if (detras) { b.setAttribute('aria-hidden', 'true'); b.tabIndex = -1; }
          else { b.removeAttribute('aria-hidden'); b.removeAttribute('tabindex'); }
        }
        if (pr.luz > LUZ_GRANDE) cambiarAGrande(li, proyectos[i]);
      });
    }

    function indiceDelante() {
      var k = window.MovilEsfera.delante(estado, puntos);
      return k < 0 ? -1 : visibles[k];
    }

    /* El pie cambia cuando la esfera se ASIENTA, no mientras gira: el
       movimiento ya lo pone el giro, y un título que parpadea con cada
       tesela que pasa no se puede leer. */
    function anunciar() {
      var i = indiceDelante();
      if (i < 0) {
        nodos.titulo.textContent = '';
        nodos.meta.textContent = '';
        return;
      }
      var p = proyectos[i];
      nodos.titulo.textContent = p.titulo;
      nodos.meta.textContent = p.categoria + ' ' + window.MovilEsfera.numero(i) + '/' + total();
    }

    function avanzar(ms) {
      estado = window.MovilEsfera.avanzar(estado, ms, puntos);
      dibujar();
      if (!estado.animando) anunciar();
    }

    /* El reloj sólo corre mientras hay movimiento: quieta, la esfera no gasta
       ni un fotograma. */
    function programar() {
      if (pendiente || congelado || !estado.animando) return;
      pendiente = true;
      fotograma(function (t) {
        pendiente = false;
        var ms = ultimoT === null ? 16 : Math.max(0, Math.min(64, t - ultimoT));
        ultimoT = t;
        avanzar(ms);
        if (estado.animando) programar();
        else ultimoT = null;
      });
    }

    function soltarAhora(msDesdeUltimo) {
      estado = window.MovilEsfera.soltar(estado, puntos,
        { reducido: reducido, msDesdeUltimo: msDesdeUltimo });
      dibujar();
      if (estado.animando) programar();
      else anunciar();
    }

    function llevarA(k) {
      estado = window.MovilEsfera.apuntar(estado, puntos[k], reducido);
      dibujar();
      if (estado.animando) programar();
      else anunciar();
    }

    /* Qué hace un toque sobre la tesela de índice `i` (lista completa): la
       de delante se abre; una lateral visible se trae delante, sin abrirla,
       para que nunca se abra por accidente algo que se veía pequeño y de
       lado; cualquier otra cosa (fondo, una de detrás) sólo asienta la
       esfera, por si el toque la pilló girando. */
    function tocar(i, enfocar) {
      var k = visibles.indexOf(i);
      if (k < 0) { soltarAhora(Infinity); return; }
      if (i === indiceDelante()) {
        estado = window.MovilEsfera.traer(estado, puntos[k]);
        dibujar();
        anunciar();
        /* Con fotos, el primer toque abre la corona; sin ellas no hay nada
           que desplegar y se va al visor como antes. */
        if (proyectos[i].piezas && proyectos[i].piezas.length) abrirCorona(i, enfocar);
        else alAbrir(proyectos[i].id);
        return;
      }
      var pr = window.MovilEsfera.proyectar(estado, [puntos[k]], medir())[0];
      if (pr.visible) llevarA(k);
      else soltarAhora(Infinity);
    }

    /* LA CORONA (spec docs/superpowers/specs/2026-09-30-esfera-corona-design.md).
       Las fotos del trabajo de delante salen de detrás de su portada y se
       colocan alrededor (`MovilCorona.colocar`). Cada foto nace en el centro
       de la portada, pequeña y transparente, y la transición de
       css/luque.css la lleva a su sitio; al cerrar, el camino inverso. */
    function portadaEnReposo(medidas) {
      var g = window.MovilEsfera.geometria(medidas);
      return { x: g.cx, y: g.cy, ancho: g.tesela, alto: g.tesela * 1.25 };
    }

    function trasladar(x, y, escala) {
      return 'translate3d(' + x.toFixed(1) + 'px,' + y.toFixed(1) + 'px,0) scale(' + escala + ')';
    }

    function abrirCorona(i, enfocar) {
      cerrarCorona(false);
      var p = proyectos[i];
      var medidas = medir();
      var portada = portadaEnReposo(medidas);
      var sitio = window.MovilCorona.colocar(p.piezas.length, portada, medidas);
      capaCorona.setAttribute('aria-label', 'Fotos de ' + p.titulo);
      capaCorona.removeAttribute('aria-hidden');
      var fotos = p.piezas.map(function (pieza, k) {
        var f = sitio.fotos[k];
        var b = document.createElement('button');
        b.type = 'button';
        b.className = 'esfera-foto';
        b.dataset.pieza = String(k + 1);
        b.setAttribute('aria-label', 'Abrir la foto ' + (k + 1) + ' de ' + p.titulo);
        b.style.setProperty('--i', String(k));
        b.style.width = f.ancho.toFixed(1) + 'px';
        b.style.height = f.alto.toFixed(1) + 'px';
        var img = document.createElement('img');
        img.alt = p.titulo + ', foto ' + (k + 1) + ' de ' + p.piezas.length;
        img.decoding = 'async';
        img.draggable = false;
        img.src = pieza.miniatura || pieza.url;
        /* Una miniatura que no llega deja el hueco gris, como las teselas, y
           no el icono de imagen rota del navegador. */
        img.addEventListener('error', function () { b.classList.add('sin-foto'); });
        b.appendChild(img);
        var centro = trasladar(portada.x - f.ancho / 2, portada.y - f.alto / 2, 0.3);
        b.style.transform = centro;
        capaCorona.appendChild(b);
        return { boton: b, centro: centro,
                 destino: trasladar(f.x - f.ancho / 2, f.y - f.alto / 2, 1) };
      });
      /* Un reflujo entre la posición de salida y la de llegada: sin él el
         navegador calcula el estilo una sola vez y no hay transición. */
      void capaCorona.offsetWidth;
      fotos.forEach(function (f) {
        f.boton.style.transform = f.destino;
        f.boton.classList.add('fuera');
      });
      corona = { i: i, fotos: fotos };
      raiz.classList.add('con-corona');
      teselas[i].classList.remove('volviendo');
      teselas[i].classList.add('en-corona');
      dibujar();
      if (enfocar && fotos.length) fotos[0].boton.focus({ preventScroll: true });
    }

    /* `animar` a falso cuando lo que viene detrás ya se mueve —un arrastre, la
       rueda, un filtro, el visor—: la corona se va de golpe y no estorba. */
    function cerrarCorona(animar) {
      if (!corona) return;
      var c = corona;
      corona = null;
      raiz.classList.remove('con-corona');
      capaCorona.setAttribute('aria-hidden', 'true');
      var li = teselas[c.i];
      li.classList.remove('en-corona');
      var suave = animar && !reducido;
      /* `--j` es el turno de vuelta: la última en salir es la primera en
         volver, y la cascada se lee como un recogerse, no como otra salida. */
      c.fotos.forEach(function (f, k) {
        f.boton.style.setProperty('--j', String(c.fotos.length - 1 - k));
        f.boton.classList.remove('fuera');
        f.boton.classList.add('saliendo');
        f.boton.tabIndex = -1;
        if (suave) f.boton.style.transform = f.centro;
      });
      function quitar() {
        c.fotos.forEach(function (f) {
          if (f.boton.parentNode) f.boton.parentNode.removeChild(f.boton);
        });
      }
      if (suave) {
        setTimeout(quitar, CORONA_MS + CORONA_PASO * c.fotos.length);
        li.classList.add('volviendo');
        setTimeout(function () { li.classList.remove('volviendo'); }, CORONA_MS);
      } else {
        quitar();
      }
      dibujar();
    }

    function abrirPieza(n) {
      if (corona) alAbrir(proyectos[corona.i].id, n);
    }

    /* Un toque con la corona abierta: una foto abre esa foto; la portada, la
       primera; cualquier otra cosa (el fondo, otra portada) la cierra. */
    function tocarConCorona(g) {
      if (g.foto) abrirPieza(g.foto);
      else if (g.indice === corona.i) abrirPieza(1);
      else cerrarCorona(true);
    }

    function piezaDeEvento(e) {
      var b = e.target && e.target.closest ? e.target.closest('.esfera-foto') : null;
      return b && capaCorona.contains(b) && !b.classList.contains('saliendo')
        ? Number(b.dataset.pieza) : 0;
    }

    function indiceDeEvento(e) {
      var li = e.target && e.target.closest ? e.target.closest('li.esfera-tesela') : null;
      return li && lista.contains(li) ? Number(li.dataset.indice) : -1;
    }

    /* El toque se decide con `pointerdown`/`pointerup` y NO con `click`, y la
       tesela sale del `pointerdown`. Es la lección de
       `js/diagnostico-toques.js` (retirado con la rejilla): si el `down` y el
       `up` caen en elementos distintos, el navegador manda el `click` al
       ancestro común y el botón no se entera. En una esfera que se mueve bajo
       el dedo eso pasaría a menudo; con la captura de abajo, el `up` llega
       SIEMPRE a la raíz. */
    /* Un gesto que empieza en un enlace o un botón que no es una tesela —la
       pastilla «Contacto», que vive dentro de la raíz— no es de la esfera.
       Sin esta guarda, la captura de abajo se quedaba el puntero y el clic
       nunca llegaba al enlace: medido en el panel, la pastilla no abría nada. */
    function esAjeno(e) {
      if (enElSelector(e)) return true;
      var el = e.target && e.target.closest ? e.target.closest('a, button') : null;
      return !!el && !lista.contains(el) && !capaCorona.contains(el);
    }

    /* El selector de categorías tiene sus propios gestos y sus propias
       flechas: nada que empiece en él gira la esfera. */
    function enElSelector(e) {
      return !!(nodos.modos && e.target && e.target.closest && nodos.modos.contains(e.target));
    }

    /* El gesto es de UN dedo, el primero. Con dos, cada `pointermove`
       alternaba entre ellos y el delta pasaba a ser la distancia entre los
       dedos: la esfera daba tirones de lado a lado (revisión final). Los
       eventos de cualquier otro puntero se ignoran. */
    function esDelGesto(e) { return gesto !== null && e.pointerId === gesto.id; }

    raiz.addEventListener('pointerdown', function (e) {
      if (congelado || transicionando || !visibles.length || esAjeno(e)) return;
      if (gesto !== null && e.pointerId !== gesto.id) return;
      /* `enMarcha`: la esfera giraba por inercia cuando llegó el dedo. Un
         toque así es para FRENARLA, como en cualquier lista con inercia, y
         no puede abrir la portada que pasaba por delante en ese instante. */
      gesto = { id: e.pointerId, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY,
                t: e.timeStamp, indice: indiceDeEvento(e), movido: false,
                enMarcha: estado.animando && estado.objetivo === null,
                foto: piezaDeEvento(e) };
      /* Pillar la esfera en marcha la para, como una peonza bajo el dedo. */
      estado = { q: estado.q, vel: { h: 0, v: 0 }, objetivo: null, animando: false };
      try { raiz.setPointerCapture(e.pointerId); } catch (sinPunteroActivo) {}
    });

    raiz.addEventListener('pointermove', function (e) {
      if (!esDelGesto(e)) return;
      if (!gesto.movido &&
          Math.hypot(e.clientX - gesto.x0, e.clientY - gesto.y0) < UMBRAL_TOQUE) return;
      /* Empezar a girar cierra la corona, y el mismo gesto sigue girando. */
      if (!gesto.movido && corona) cerrarCorona(false);
      gesto.movido = true;
      var f = visibles.length === 1 ? RESISTENCIA_SOLO : 1;
      estado = window.MovilEsfera.arrastrar(estado,
        (e.clientX - gesto.x) * f, (e.clientY - gesto.y) * f,
        medir().ancho, e.timeStamp - gesto.t);
      gesto.x = e.clientX;
      gesto.y = e.clientY;
      gesto.t = e.timeStamp;
      dibujar();
    });

    raiz.addEventListener('pointerup', function (e) {
      if (!esDelGesto(e)) return;
      var g = gesto;
      gesto = null;
      if (!g.movido && Math.hypot(e.clientX - g.x0, e.clientY - g.y0) < UMBRAL_TOQUE) {
        if (g.enMarcha) soltarAhora(Infinity);
        else if (corona) tocarConCorona(g);
        else tocar(g.indice);
        return;
      }
      soltarAhora(e.timeStamp - g.t);
    });

    /* Una llamada entrante o el gesto de sistema del borde se quedan el dedo:
       nunca es un toque, y la esfera tiene que asentarse igual. */
    raiz.addEventListener('pointercancel', function (e) {
      if (!esDelGesto(e)) return;
      gesto = null;
      soltarAhora(Infinity);
    });

    /* Sólo el clic de TECLADO (Intro o espacio sobre un botón) trae
       `detail` 0; el de dedo o ratón ya lo atendió `pointerup`. */
    lista.addEventListener('click', function (e) {
      if (e.detail !== 0 || congelado || transicionando) return;
      var i = indiceDeEvento(e);
      if (corona) {
        if (i === corona.i) abrirPieza(1);
        else if (i >= 0) cerrarCorona(true);
        return;
      }
      if (i >= 0) tocar(i, true);
    });

    /* Intro o espacio sobre una foto de la corona: el mismo criterio que el
       clic de teclado de las teselas, `detail` 0. En la raíz y no en la capa:
       la capa se crea en `pintar()`, que corre después de enganchar esto. */
    raiz.addEventListener('click', function (e) {
      if (e.detail !== 0 || congelado) return;
      var n = piezaDeEvento(e);
      if (n) abrirPieza(n);
    });

    var TECLAS = { ArrowRight: 'derecha', ArrowLeft: 'izquierda',
                   ArrowUp: 'arriba', ArrowDown: 'abajo' };

    raiz.addEventListener('keydown', function (e) {
      if (enElSelector(e) || transicionando) return;
      if (e.key === 'Escape' && corona) {
        e.preventDefault();
        var portada = teselas[corona.i].querySelector('button');
        cerrarCorona(true);
        portada.focus({ preventScroll: true });
        return;
      }
      var dir = TECLAS[e.key];
      if (dir && corona) cerrarCorona(true);
      if (!dir || congelado || !visibles.length) return;
      e.preventDefault();
      var k = window.MovilEsfera.vecina(estado, puntos, dir);
      if (k < 0) return;
      llevarA(k);
      teselas[visibles[k]].querySelector('button').focus({ preventScroll: true });
    });

    /* La rueda, para la ventana de escritorio estrechada: gira en vertical, y
       con mayúsculas en horizontal. Con movimiento reducido cada golpe salta
       a la vecina, porque girar un poco y volver al sitio sería movimiento
       sin resultado. */
    raiz.addEventListener('wheel', function (e) {
      if (congelado || transicionando || !visibles.length) return;
      e.preventDefault();
      cerrarCorona(false);
      var dx = e.shiftKey ? -e.deltaY : -e.deltaX;
      var dy = e.shiftKey ? 0 : -e.deltaY;
      if (reducido) {
        var dir = Math.abs(dx) > Math.abs(dy)
          ? (dx < 0 ? 'derecha' : 'izquierda')
          : (dy < 0 ? 'abajo' : 'arriba');
        llevarA(window.MovilEsfera.vecina(estado, puntos, dir));
        return;
      }
      estado = window.MovilEsfera.arrastrar(estado, dx * 0.5, dy * 0.5, medir().ancho, 16);
      soltarAhora(0);
    }, { passive: false });

    /* De dónde sale la foto del visor y adónde vuelve al cerrar: la foto
       `pieza` de la corona si está abierta para ese trabajo; si no, la
       portada. */
    function origenDe(id, pieza) {
      if (corona && proyectos[corona.i].id === id) {
        var f = corona.fotos[pieza - 1];
        if (f) return f.boton;
      }
      return elementoDe(id);
    }

    function elementoDe(id) {
      for (var i = 0; i < proyectos.length; i++) {
        if (proyectos[i].id === id) return teselas[i].querySelector('button');
      }
      return null;
    }

    /* La misma regla que tenía `MovilHoja.filtrarDesdeRuta`: abrir un
       proyecto o la hoja de contacto no dice nada del filtro. Lo que sí hace
       abrir un proyecto es apuntarlo, porque el visor puede moverse de
       trabajo por su eje horizontal y al cerrar hay que dejar delante el
       ÚLTIMO, no el que se tocó.

       El foco se mueve sólo si ya estaba dentro de la esfera: es el caso del
       visor que al cerrar devuelve el foco a la tesela que lo abrió
       (js/movil-visor.js), y esta función corre DESPUÉS de aquélla porque
       index.html la suscribe después. Si el foco estaba en otro sitio, no se
       le roba. */
    function aplicar(ruta) {
      /* La primera ruta, venga la que venga, es la carga: no anima. */
      var animado = !primeraRuta;
      primeraRuta = false;
      if (ruta.tipo === 'proyecto') {
        recordado = ruta.valor;
        /* La corona sigue abierta detrás del visor del MISMO trabajo, para
           que al cerrar la foto vuelva a su hueco (visor premium,
           2026-09-30); el de otro trabajo —un enlace— la cierra. */
        if (corona && proyectos[corona.i].id !== ruta.valor) cerrarCorona(false);
        return;
      }
      if (ruta.tipo === 'contacto') return;
      var cat = ruta.tipo === 'categoria' ? ruta.valor : null;
      if (modos) modos.poner(cat || 'todos', animado);
      if (cat !== categoria) reconstruir(cat, animado);
      if (recordado === null) return;
      var id = recordado;
      recordado = null;
      var i = -1;
      for (var n = 0; n < proyectos.length; n++) if (proyectos[n].id === id) i = n;
      var k = visibles.indexOf(i);
      if (k < 0) return;
      var enfocado = raiz.contains(document.activeElement);
      estado = window.MovilEsfera.traer(estado, puntos[k]);
      dibujar();
      anunciar();
      if (enfocado) teselas[i].querySelector('button').focus({ preventScroll: true });
    }

    pintar();
    reconstruir(null);
    if (nodos.modos && window.MovilModos) {
      /* «Todo» y las categorías de la barra que tienen algún trabajo, en su
         orden. Elegir NAVEGA, como todo en el sitio: la ruta reconstruye. */
      var cats = [{ id: 'todos', nombre: 'Todo' }].concat(
        (opciones.categorias || []).filter(function (c) {
          return proyectos.some(function (p) { return p.categoria === c.id; });
        }));
      modos = window.MovilModos.crear(nodos.modos, cats, {
        reducido: reducido,
        alElegir: function (id) {
          if (id === 'todos') window.Router.ir('todos', null);
          else window.Router.ir('categoria', id);
        }
      });
      modos.poner('todos', false);
    }

    return {
      delante: function () { var i = indiceDelante(); return i < 0 ? null : proyectos[i].id; },
      estado: function () { return estado; },
      proyeccion: function () {
        return window.MovilEsfera.proyectar(estado, puntos, medir()).map(function (pr, k) {
          return { id: proyectos[visibles[k]].id, x: pr.x, y: pr.y, luz: pr.luz, visible: pr.visible };
        });
      },
      avanzar: avanzar,
      /* Girar el teléfono, o encenderse el lado móvil: la esfera y el
         selector se vuelven a medir. */
      redibujar: function () { dibujar(); if (modos) modos.recolocar(); },
      elementoDe: elementoDe,
      origenDe: origenDe,
      corona: function () { return corona ? proyectos[corona.i].id : null; },
      aplicar: aplicar,
      congelar: function () { congelado = true; gesto = null; },
      descongelar: function () { congelado = false; programar(); }
    };
  }

  function elementoDe(id) { return actual ? actual.elementoDe(id) : null; }
  function origenDe(id, pieza) { return actual ? actual.origenDe(id, pieza) : null; }
  function redibujar() { if (actual) actual.redibujar(); }
  function aplicar(ruta) { if (actual) actual.aplicar(ruta); }
  function congelar() { if (actual) actual.congelar(); }
  function descongelar() { if (actual) actual.descongelar(); }

  return {
    miniaturaDe: miniaturaDe,
    init: init,
    elementoDe: elementoDe,
    origenDe: origenDe,
    redibujar: redibujar,
    aplicar: aplicar,
    congelar: congelar,
    descongelar: descongelar
  };
})();
