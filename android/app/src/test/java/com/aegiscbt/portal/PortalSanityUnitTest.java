package com.aegiscbt.portal;

import static org.junit.Assert.*;

import org.junit.Test;

public class PortalSanityUnitTest {

    @Test
    public void packageNamespaceMatchesConfig() {
        assertEquals("com.aegiscbt.portal", PortalSanityUnitTest.class.getPackage().getName());
    }
}
