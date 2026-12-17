package io.github.litlupe

import com.intellij.codeInspection.htmlInspections.HtmlUnknownAttributeInspection
import com.intellij.testFramework.fixtures.BasePlatformTestCase

class LitBindingInspectionTest : BasePlatformTestCase() {
    fun testBooleanAndPropertyBindingsInInjectedHtml() {
        val source =
            $$"""
            import { html } from 'lit';
            const expanded = true, query = 'search';
            html`<section ?data-expanded=${expanded} badattr>
                <input ?disabled=${!expanded} .value=${query}>
                <input ?disabled="${expanded}" .value='${query}'>
            </section>`;
            """.trimIndent()
        assertEquals(setOf("badattr"), unknownAttributes("view.ts", source))
    }

    fun testEventBindingsInInjectedHtml() {
        myFixture.addFileToProject("package.json", """{"dependencies":{"lit":"3.3.3"}}""")
        myFixture.addFileToProject("node_modules/lit/index.d.ts", "export declare const html: any;")
        val source =
            $$"""
            import { html } from 'lit';
            const handler = () => {};
            const view = html`<input @change=${(e: Event) => {}} badattr />
                <button @click="${handler}" @item-saved=${handler} @static="handler" @bare></button>`;
            function shadow(html: any) { return html`<input @shadow=${handler}>`; }
            """.trimIndent()
        assertEquals(setOf("badattr", "@static", "@bare", "@shadow"), unknownAttributes("view.ts", source))
    }

    fun testAdjacentExpressionsRemainInvalid() {
        val source =
            $$"""
            import { html } from 'lit';
            const a = () => {}, b = () => {};
            html`<button @click=${a}${b} @change="${a}${b}" @input="${a}${''}" @blur=${a}></button>`;
            html`<input ?disabled=${a}${b} .value="${a}${b}">`;
            """.trimIndent()
        assertEquals(setOf("@click", "@change", "@input", "?disabled", ".value"), unknownAttributes("view.ts", source))
    }

    fun testMalformedBindingsRemainInvalid() {
        val source =
            $$"""
            import { html } from 'lit';
            html`<input ?=${a} .=${b} ?bare .static="text" ?mixed="x${a}" .mixed="${a}x">`;
            """.trimIndent()
        assertEquals(setOf("?", ".", "?bare", ".static", "?mixed", ".mixed"), unknownAttributes("view.ts", source))
    }

    fun testUnrelatedTemplatesAndPlainHtml() {
        val source = $$"import { html } from './other'; html`<input @change=${handler} ?disabled=${a} .value=${b}>`;"
        assertEquals(setOf("@change", "?disabled", ".value"), unknownAttributes("other.ts", source))
        assertEquals(setOf("@click"), unknownAttributes("index.html", "<button @click='go()'></button>"))
    }

    fun testJavaScriptListenerValues() {
        val source =
            $$"""
            import { html } from 'lit-html';
            const handler = () => {};
            html`<input @input=${handler}/><button @click = '${handler}'
                @prefix="x${handler}" @suffix="${handler}x" ?disabled=${true}></button>`;
            """.trimIndent()
        assertEquals(setOf("@prefix", "@suffix"), unknownAttributes("view.js", source))
    }

    fun testAliasedAndNamespacedImports() {
        val source =
            $$"""
            import { html as view } from 'lit';
            import * as Lit from 'lit';
            view`<input @change=${handler} ?disabled=${true} .value=${query} badalias>`;
            Lit.html`<button @click=${handler} ?hidden=${false} .title=${query} badnamespace></button>`;
            """.trimIndent()
        assertEquals(setOf("badalias", "badnamespace"), unknownAttributes("view.ts", source))
    }

    private fun unknownAttributes(
        file: String,
        source: String,
    ): Set<String> {
        myFixture.enableInspections(HtmlUnknownAttributeInspection())
        myFixture.configureByText(file, source)
        return myFixture
            .doHighlighting()
            .filter { it.inspectionToolId == "HtmlUnknownAttribute" }
            .map { source.substring(it.startOffset, it.endOffset) }
            .toSet()
    }
}
